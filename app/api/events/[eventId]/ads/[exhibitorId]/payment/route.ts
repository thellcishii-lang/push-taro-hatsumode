// app/api/events/[eventId]/ads/[exhibitorId]/payment/route.ts
// 広告の入金確認（主催者だけ・手動記録）。
// body: { action: 'paid' | 'unpaid' | 'canceled', note?: string }
// - 'paid': 入金を確認したとして記録する。有料の広告は承認済みなら
//   この時点で掲載が始まり、クーポンも有効化される。
// - 'unpaid': 未入金に戻す。'canceled': 掲載を終了する。
// どちらも掲載が止まり、クーポン実体は無効化される
// （lib/event-ads.ts の setAdPayment）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { setAdPayment, type AdPaymentAction } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const action = body.action;
  if (action !== 'paid' && action !== 'unpaid' && action !== 'canceled') {
    return NextResponse.json(
      { error: 'action が不正です' },
      { status: 400 },
    );
  }
  const note = typeof body.note === 'string' ? body.note : null;

  const result = await setAdPayment(
    eventId,
    exhibitorId,
    action as AdPaymentAction,
    note,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, placement: result.placement });
}
