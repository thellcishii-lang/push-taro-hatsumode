// app/api/events/[eventId]/site/theme-posts/[postId]/route.ts
// お題投稿の表示／非表示の切り替え（主催者本人だけ）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { setThemePostHidden } from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; postId: string }> },
) {
  const { eventId, postId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  if (typeof body.hidden !== 'boolean') {
    return NextResponse.json(
      { error: '表示設定の形式が不正です' },
      { status: 400 },
    );
  }
  const updated = await setThemePostHidden(eventId, postId, body.hidden);
  if (!updated) {
    return NextResponse.json(
      { error: '投稿が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ hidden: body.hidden });
}
