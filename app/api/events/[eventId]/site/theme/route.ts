// app/api/events/[eventId]/site/theme/route.ts
// お題（参加者投稿）の公開取得と投稿。
// - GET: 本家特設サイトと参拝者画面が読む公開用。非表示の投稿は出さない。
// - POST: 参拝者本人の投稿。認証は他の参拝者 API と同じ作法
//   （端末認証のトークンから memberId を導き、登録済みの端末だけ許可）。
//   投稿できるのは、お題が有効で、イベントが開催中（終了していない）
//   の間だけ。投稿は即時公開され、主催者が後から非表示にできる。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS, jstDateString } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import {
  normalizeThemePostInput,
  sitePhaseFor,
} from '@/lib/event-site';
import { createThemePost, listThemePosts } from '@/lib/event-site-pages';
import { enqueueThemePostForSocial } from '@/lib/event-social';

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
  const posts = theme.enabled
    ? await listThemePosts(eventId, limit ? { limit } : undefined)
    : [];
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
  if (!subscriberSnap.exists) {
    return NextResponse.json(
      { error: 'このイベントに登録していません' },
      { status: 403 },
    );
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

  const post = await createThemePost(eventId, auth.memberId, input);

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
