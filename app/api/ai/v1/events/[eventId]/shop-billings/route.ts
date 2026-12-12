// app/api/ai/v1/events/[eventId]/shop-billings/route.ts
// AI編集: 出店者課金（集金）の状態確認。出店者ごとの課金状態・
// 支払い記録・入金合計を、管理画面の一覧（GET
// /api/events/[eventId]/shop-billings）と同じ内容で返す。状態は
// すべてローカル記録（Webhook で蓄積した Firestore）が正で、
// Stripe API へは問い合わせない。あわせて集計レポート画面と同じ
// 期間集計（aggregate）も返す（集計対象は一覧と同じ直近1,000件）。
// 集金オプションが無効な契約では、管理画面と同じく 404 にして
// 機能の存在自体を隠す（契約の解決はイベントの所有者から行う）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors } from '@/lib/event-coupon';
import { listAdPlacements } from '@/lib/event-ads';
import {
  findEnabledBillingOrganizer,
  listBillingPayments,
  listShopBillings,
  manualAdPaymentRecords,
  summarizeBillingPayments,
  summarizePaymentsByMonth,
} from '@/lib/event-billing';
import {
  getConnectState,
  toConnectPublicState,
} from '@/lib/stripe-connect';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findEnabledBillingOrganizer(guard.event.ownerUid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }

  const [exhibitors, billings, recentPayments, allPayments, placements] =
    await Promise.all([
      listExhibitors(eventId),
      listShopBillings(db, eventId),
      listBillingPayments(db, eventId, 50),
      listBillingPayments(db, eventId, 1000),
      listAdPlacements(eventId),
    ]);
  // 広告の手動入金確認も集計に入れる（Stripe 分は二重計上しない）。
  const paymentsWithManualAds = [
    ...allPayments,
    ...manualAdPaymentRecords([...placements.values()], allPayments),
  ];
  const summary = summarizePaymentsByMonth(paymentsWithManualAds, new Date());
  const aggregate = summarizeBillingPayments(paymentsWithManualAds, exhibitors);

  // Stripe Connect の接続状態（読み取り専用。接続自体は主催者の操作）。
  // 取得に失敗しても課金状態の応答自体は止めない。
  const connect = toConnectPublicState(
    await getConnectState(db, organizer.contractId).catch(() => null),
  );

  return NextResponse.json({
    stripeConnect: connect,
    exhibitors: exhibitors.map((exhibitor) => ({
      id: exhibitor.id,
      name: exhibitor.name,
    })),
    billings,
    payments: recentPayments,
    summary: {
      currentMonthKey: summary.currentMonthKey,
      currentMonthTotal: summary.currentMonthTotal,
      previousMonthKey: summary.previousMonthKey,
      previousMonthTotal: summary.previousMonthTotal,
    },
    aggregate,
  });
}
