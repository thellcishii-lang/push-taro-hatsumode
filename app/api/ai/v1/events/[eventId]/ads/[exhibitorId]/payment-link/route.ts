// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment-link/route.ts
// AI編集: 広告料金の Stripe 支払いリンク発行。管理画面と同じ
// lib/advertiser-payment-link.ts の issueAdvertiserPaymentLink を通す。
// 金額は広告設定の料金（event.adsPrice）。発行したリンク（checkoutUrl）
// は主催者にそのまま伝える前提で返す。支払いが完了すると Webhook で
// 入金確認済みになる（AI が入金を記録する操作はない）。
// お金の発行なので、ガイドの確認ルール（確認カード＋明示的な承認が
// ある場合だけ呼ぶ）を守る前提で用意する。実行したら編集履歴に残す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { issueAdvertiserPaymentLink } from '@/lib/advertiser-payment-link';
import { getExhibitor } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await issueAdvertiserPaymentLink(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  const summary = `広告料金の支払いリンクを発行しました（「${exhibitor?.name ?? exhibitorId}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'ads',
    summary,
  });
  return NextResponse.json({
    ok: true,
    checkoutUrl: result.checkoutUrl,
    placement: result.placement,
    summary,
  });
}
