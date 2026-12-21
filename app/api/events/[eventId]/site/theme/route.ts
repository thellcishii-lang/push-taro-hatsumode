// app/api/events/[eventId]/site/theme/route.ts
// お題（参加者投稿）の公開取得と投稿。
// - GET: 本家特設サイトと参拝者画面が読む公開用。非表示の投稿は出さない。
// - POST: 参拝者本人の投稿。認証は他の参拝者 API と同じ作法
//   （端末認証のトークンから memberId を導き、登録済みの端末だけ許可）。
//   登録済みでない場合は出店者セッションでも投稿できる（表示名は
//   店舗名で固定）。チャットのトーク一覧からお題へ入る導線のため。
//   投稿できるのは、お題が有効で、イベントが開催中（終了していない）
//   の間だけ。投稿は即時公開され、主催者が後から非表示にできる。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS, jstDateString } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getRequestAuth } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import { getEvent } from '@/lib/event-store';
import {
  normalizeThemePostInput,
  sitePhaseFor,
} from '@/lib/event-site';
import { createThemePost, listThemePosts } from '@/lib/event-site-pages';
import { enqueueThemePostForSocial } from '@/lib/event-social';
import { listBlockedOtherMemberIds } from '@/lib/member-friend-store';
import { recordMemberDisplayName } from '@/lib/member-display-name';

export const dynamic = 'force-dynamic';

/** 一覧ページ用の取得上限（公開一覧の既定上限より多めに取る）。 */
const MAX_THEME_LIST_LIMIT = 500;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event || !event.siteEnabled) {
    return NextResponse.json(
      { error: '特設サイトが見つかりません' },
      { status: 404 },
    );
  }
  const theme = event.siteSettings.theme;
  // 一覧ページは ?limit= で多めに取る（上限 MAX_THEME_LIST_LIMIT）。
  const rawLimit = Number(new URL(request.url).searchParams.get('limit'));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), MAX_THEME_LIST_LIMIT)
      : undefined;
  const allPosts = theme.enabled
    ? await listThemePosts(eventId, limit ? { limit } : undefined)
    : [];
  // 本人が分かる取得では、ブロック関係の相手の投稿を出さない
  // （匿名の公開取得はそのまま）。
  const optionalAuth = await memberIdFromRequest(request);
  const viewerMemberId =
    'memberId' in optionalAuth ? optionalAuth.memberId : null;
  const blockedOthers = viewerMemberId
    ? await listBlockedOtherMemberIds(viewerMemberId)
    : new Set<string>();
  const posts = allPosts.filter((post) => !blockedOthers.has(post.memberId));
  return NextResponse.json({
    theme,
    posts: posts.map((post) => ({
      id: post.id,
      name: post.name,
      text: post.text,
      createdAt: post.createdAt,
    })),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event || !event.siteEnabled) {
    return NextResponse.json(
      { error: '特設サイトが見つかりません' },
      { status: 404 },
    );
  }
  if (!event.siteSettings.theme.enabled) {
    return NextResponse.json(
      { error: 'お題は現在受け付けていません' },
      { status: 403 },
    );
  }
  // 投稿はアプリが使える期間中だけ（終了後はサイトに投稿欄自体が出ない）。
  if (
    event.status !== 'live' ||
    sitePhaseFor(event, jstDateString(new Date())) === 'ended'
  ) {
    return NextResponse.json(
      { error: '開催期間中のみ投稿できます' },
      { status: 403 },
    );
  }

  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();

  // 投稿者の確定: 登録済みの参拝者が基本。出店者セッションの場合は
  // 出店者本人として投稿できる（チャットのトーク一覧からもお題に
  // 投稿できるようにするため）。その場合の表示名は店舗名で固定し、
  // 投稿者IDは参拝者と衝突しない形にする。
  let authorId = auth.memberId;
  let exhibitorName: string | null = null;
  if (!subscriberSnap.exists) {
    const requestAuth = await getRequestAuth(request);
    const exhibitor =
      requestAuth?.exhibitor && requestAuth.exhibitor.eventId === eventId
        ? await getExhibitor(eventId, requestAuth.exhibitor.exhibitorId)
        : null;
    if (!exhibitor) {
      return NextResponse.json(
        { error: 'このイベントに登録していません' },
        { status: 403 },
      );
    }
    authorId = `exhibitor:${exhibitor.id}`;
    exhibitorName = exhibitor.name;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  let input;
  try {
    input = normalizeThemePostInput(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力内容が不正です' },
      { status: 400 },
    );
  }
  if (exhibitorName) input = { ...input, name: exhibitorName };

  // 名前入力は正本へ書き戻し、友達一覧などへも反映させる（参拝者のみ）
  if (!exhibitorName) {
    await recordMemberDisplayName({
      eventId,
      memberId: authorId,
      name: input.name,
    });
  }

  const post = await createThemePost(eventId, authorId, input);

  // SNS 投稿キューが有効なイベントでは、投稿をそのままキューに入れる。
  // キュー投入の失敗で参拝者の投稿自体を失敗にはしない（ベストエフォート）。
  if (event.siteSettings.snsPostEnabled) {
    try {
      await enqueueThemePostForSocial(db, eventId, {
        themePostId: post.id,
        authorName: post.name,
        text: post.text,
      });
    } catch (error) {
      console.error('[theme] SNS投稿キューへの投入に失敗:', error);
    }
  }

  return NextResponse.json(
    {
      post: {
        id: post.id,
        name: post.name,
        text: post.text,
        createdAt: post.createdAt,
      },
    },
    { status: 201 },
  );
}
