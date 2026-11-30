// app/api/events/[eventId]/site/theme-posts/route.ts
// お題投稿のモデレーション用一覧（主催者本人だけ）。
// 非表示にした投稿も含めて返す。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { listThemePosts } from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const posts = await listThemePosts(eventId, {
    includeHidden: true,
    limit: 100,
  });
  return NextResponse.json({ posts });
}
