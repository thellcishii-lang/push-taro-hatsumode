// app/api/events/[eventId]/shop-billings/route.ts
// 出店者課金オプション: 出店者ごとの課金状態一覧と収支サマリ（主催者）。
// 状態・合計はローカル記録（Webhook で蓄積した Firestore）が正。
// Webhook が届かなかった支払いを拾うため、未払いの発行済み分だけ
// 応答前に Stripe へ突き合わせる（lib/stripe-reconcile.ts）。
// オプション OFF の契約では 404 にして機能の存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { listExhibitors } from '@/lib/event-coupon';
import { listAdPlacements } from '@/lib/event-ads';
import {
  findEnabledBillingOrganizer,
  listBillingPayments,
  listShopBillings,
  manualAdPaymentRecords,
  summarizePaymentsByMonth,
} from '@/lib/event-billing';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findEnabledBillingOrganizer(guard.uid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }

  const loadAll = () =>
    Promise.all([
      listExhibitors(eventId),
      listShopBillings(db, eventId),
      listBillingPayments(db, eventId, 50),
      listBillingPayments(db, eventId, 1000),
      listAdPlacements(eventId),
    ]);
  let [exhibitors, billings, recentPayments, allPayments, placements] =
    await loadAll();
  // Webhook が届かなかった支払いの突き合わせ。状態が進んだ分だけ
  // 読み直して応答に含める（突き合わせの失敗で応答は止めない）。
  const reconciled = await reconcileEventPayments(
    db,
    organizer.contractId,
    billings,
    [...placements.values()],
  );
  if (reconciled.flipped > 0) {
    [exhibitors, billings, recentPayments, allPayments, placements] =
      await loadAll();
  }
  // 広告の手動入金確認も今月・先月の合計に入れる。
  const summary = summarizePaymentsByMonth(
    [...allPayments, ...manualAdPaymentRecords([...placements.values()], allPayments)],
    new Date(),
  );

  return NextResponse.json({
    exhibitors: exhibitors.map((exhibitor) => ({
      id: exhibitor.id,
      name: exhibitor.name,
      // クーポン課金の対象かどうか（課金管理画面の切り替え表示用）
      couponPaid: exhibitor.couponPaid,
    })),
    billings,
    payments: recentPayments,
    summary: {
      currentMonthKey: summary.currentMonthKey,
      currentMonthTotal: summary.currentMonthTotal,
      previousMonthKey: summary.previousMonthKey,
      previousMonthTotal: summary.previousMonthTotal,
    },
  });
}
