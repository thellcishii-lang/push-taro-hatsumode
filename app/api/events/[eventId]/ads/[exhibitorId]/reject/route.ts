// app/api/events/[eventId]/ads/[exhibitorId]/reject/route.ts
// 広告の却下（主催者だけ）。申請中（pending）の版を破棄する。
// 掲載版（live）はそのまま残る。申請中が無ければ 409。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { rejectShopAd } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await rejectShopAd(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, ad: result.ad });
}
