// app/api/events/[eventId]/chat/social-posts/route.ts
// チャットのトーク一覧（ハブ）の「SNS投稿」から作る投稿。
// 投稿者（登録済み参拝者 or 出店者）が書いた投稿を、そのまま
// SNS 投稿キュー（投稿待ち）に入れる。以後の扱いはお題由来・
// 主催者作成の投稿と同じ: 主催者の Muse がキュー確認 API で
// 確認フィルターに照らして投稿する（製品は投稿しない）。
// SNS投稿が有効（snsPostEnabled）なイベントだけ受け付ける。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getEvent } from '@/lib/event-store';
import { requireChatPoster } from '@/lib/chat-poster-auth';
import { normalizeChatName } from '@/lib/event-chat';
import { consumeChatPostQuota } from '@/lib/event-chat-store';
import {
  createVisitorSocialPost,
  destinationsForPost,
  parseSocialPostInput,
} from '@/lib/event-social';
import { recordMemberDisplayName } from '@/lib/member-display-name';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const auth = await requireChatPoster(request, eventId);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  if (!event.siteSettings.snsPostEnabled) {
    return NextResponse.json(
      { error: 'SNS投稿は現在受け付けていません' },
      { status: 403 },
    );
  }
  if (event.status === 'ended' || event.finalizedAt) {
    return NextResponse.json(
      { error: 'イベントは終了しました' },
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
  const parsed = parseSocialPostInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // 投稿者名: 出店者は店舗名で固定。参拝者は任意入力の表示名。
  let authorName = '';
  let quotaKey = '';
  if (auth.poster.kind === 'exhibitor') {
    authorName = auth.poster.exhibitor.name;
    quotaKey = `exhibitor:${auth.poster.exhibitor.id}`;
  } else {
    try {
      authorName = normalizeChatName(
        (body as Record<string, unknown>).name,
      );
    } catch {
      return NextResponse.json(
        { error: '表示名の形式が不正です' },
        { status: 400 },
      );
    }
    quotaKey = auth.poster.memberId;
  }

  const quota = await consumeChatPostQuota(eventId, quotaKey);
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: '投稿が続いています。少し待ってから送ってください。',
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      { status: 429 },
    );
  }

  // 名前入力は正本へ書き戻し、友達一覧などへも反映させる（参拝者のみ）
  if (auth.poster.kind !== 'exhibitor') {
    await recordMemberDisplayName({
      eventId,
      memberId: auth.poster.memberId,
      name: authorName,
    });
  }

  const post = await createVisitorSocialPost(db, eventId, {
    ...parsed.value,
    authorName,
  });
  return NextResponse.json(
    {
      ok: true,
      post: { ...post, destinations: destinationsForPost(post) },
    },
    { status: 201 },
  );
}
