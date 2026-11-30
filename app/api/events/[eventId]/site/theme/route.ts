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

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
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
  const posts = theme.enabled ? await listThemePosts(eventId) : [];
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
