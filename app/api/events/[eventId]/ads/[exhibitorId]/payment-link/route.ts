// app/api/events/[eventId]/ads/[exhibitorId]/payment-link/route.ts
// 広告料金の Stripe 支払いリンク発行（主催者だけ）。
// 金額は広告設定の料金（event.adsPrice）。発行したリンクで支払いが
// 完了すると、Webhook 経由で入金確認済みになり、承認済みの広告は
// 掲載が始まる（lib/advertiser-payment-link.ts）。
// 再発行は新しいリンクで上書きする。入金確認済みには発行できない。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { issueAdvertiserPaymentLink } from '@/lib/advertiser-payment-link';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await issueAdvertiserPaymentLink(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({
    ok: true,
    checkoutUrl: result.checkoutUrl,
    placement: result.placement,
  });
}
