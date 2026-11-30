// app/api/events/[eventId]/social-queue/route.ts
// Muse 用のキュー確認 API。主催者自身の Muse が朝・昼・夜に叩き、
// 投稿待ち（queued）の投稿を古い順に受け取る。
// 認証は連携キー（ヘッダ X-Queue-Key）。キーが無い・失効・不一致は 401。
// レスポンスの各要素が、そのまま SNS 投稿に使える形
// （id / text / photoUrls / destinations / createdAt）。
// あわせて確認フィルター（filters）を返す: フィルターに触れる投稿は
// 投稿せず、主催者の確認に回す（半自動の振り分け）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getEvent } from '@/lib/event-store';
import {
  destinationsForPost,
  listQueuedPosts,
  verifyQueueKey,
} from '@/lib/event-social';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const presented = request.headers.get('X-Queue-Key');
  const verified = await verifyQueueKey(db, eventId, presented);
  if (!verified) {
    return NextResponse.json(
      { error: '連携キーが無効です' },
      { status: 401 },
    );
  }

  const event = await getEvent(eventId);
  const posts = await listQueuedPosts(db, eventId);
  return NextResponse.json({
    filters: event?.siteSettings.snsFilters ?? [],
    posts: posts.map((post) => ({
      id: post.id,
      text: post.text,
      photoUrls: post.photoUrls,
      destinations: destinationsForPost(post),
      authorName: post.authorName,
      createdAt: post.createdAt,
    })),
  });
}
