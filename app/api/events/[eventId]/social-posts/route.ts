// app/api/events/[eventId]/social-posts/route.ts
// SNS 投稿キューの一覧（主催者）。お題の投稿が自動で入ったキューを、
// 投稿済み・見送りも含めて返す。実際の SNS 投稿は主催者自身の
// Muse がキュー確認 API 経由で行う（製品は投稿しない）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { destinationsForPost, listSocialPosts } from '@/lib/event-social';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const posts = await listSocialPosts(db, eventId);
  return NextResponse.json({
    posts: posts.map((post) => ({
      ...post,
      destinations: destinationsForPost(post),
    })),
    // SNS 投稿が有効かどうかと確認フィルターも一緒に返す（管理画面の案内表示用）
    snsPostEnabled: guard.event.siteSettings.snsPostEnabled,
    snsFilters: guard.event.siteSettings.snsFilters,
  });
}
