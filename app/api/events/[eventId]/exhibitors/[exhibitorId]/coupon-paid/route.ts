// app/api/events/[eventId]/exhibitors/[exhibitorId]/coupon-paid/route.ts
// 主催者向け: 出店者のクーポン課金フラグの切り替え（課金管理画面から）。
// 投稿方式が「課金」のイベントで、このお店がクーポンを出せるかを決める。
// 支払いの記録そのものは店舗課金（shop-billings）側の担当で、ここでは
// 「クーポンを出せる対象かどうか」の印だけを付け替える。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { getExhibitor, setExhibitorCouponPaid } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return NextResponse.json(
      { error: '出店者が見つかりません' },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  if (typeof body.paid !== 'boolean') {
    return NextResponse.json(
      { error: 'paid（真偽値）が必要です' },
      { status: 400 },
    );
  }

  await setExhibitorCouponPaid(eventId, exhibitorId, body.paid);
  return NextResponse.json({ ok: true, couponPaid: body.paid });
}
