// app/api/events/[eventId]/ads/route.ts
// 管理画面（広告管理）用: 広告を持つ出店者の一覧。イベント所有者だけ。
// 申請中の出店者が先に並ぶ（lib/event-ads.ts の listAdsForAdmin）。
// Webhook が届かなかった広告料金の支払いを拾うため、一覧の前に
// 未入金分の Stripe 突き合わせを行う（lib/stripe-reconcile.ts）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import {
  isAdsOptionEnabledForEvent,
  listAdPlacements,
  listAdsForAdmin,
  listAdvertisersForAdmin,
} from '@/lib/event-ads';
import { listAdsApplications } from '@/lib/ads-applications';
import { db } from '@/lib/firebase-admin';
import {
  isBillingPaymentConfigured,
  listShopBillings,
} from '@/lib/event-billing';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';
import { advertiserPaymentLinkAvailability } from '@/lib/advertiser-payment-link';
import { findOrganizerByOwnerUid } from '@/lib/organizers';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
  // Webhook が届かなかった支払いの突き合わせ。集金オプションが有効な
  // 契約だけ（Stripe の決済経路が無い契約では何もしない）。
  // 失敗しても一覧の応答は止めない。
  if (organizer?.billingOptionEnabled) {
    const [billings, placements] = await Promise.all([
      listShopBillings(db, eventId),
      listAdPlacements(eventId),
    ]);
    await reconcileEventPayments(db, organizer.contractId, billings, [
      ...placements.values(),
    ]);
  }
  const [ads, advertisers, applications] = await Promise.all([
    listAdsForAdmin(eventId),
    listAdvertisersForAdmin(eventId),
    listAdsApplications(eventId),
  ]);
  // 広告料金の支払いリンクを発行できる状態か（ボタンの有効・無効と
  // 理由表示用。発行時の判定は lib/advertiser-payment-link.ts と同じ）。
  const paymentLink = advertiserPaymentLinkAvailability({
    adsPrice: guard.event.adsPrice,
    billingOptionEnabled: organizer?.billingOptionEnabled === true,
    stripeConfigured:
      organizer?.billingOptionEnabled === true
        ? await isBillingPaymentConfigured(db, organizer.contractId)
        : false,
  });
  return NextResponse.json({
    ads,
    // 広告主一覧（広告未申請の広告主も含む）と申し込み一覧。
    advertisers,
    applications,
    // 特設サイトに応募フォームを出すかどうか。
    adsApplicationEnabled: guard.event.adsApplicationEnabled,
    // 広告の設定も一緒に返す（管理画面の案内表示用）
    adsEnabled: guard.event.adsEnabled,
    adsSlots: guard.event.adsSlots,
    adsPrice: guard.event.adsPrice,
    // 契約側の広告オプションの状態。無効な間は管理画面に
    // 「広告オプションが必要です」を出す（広告枠自体が効かない）。
    adsOptionEnabled: await isAdsOptionEnabledForEvent(guard.event),
    paymentLink,
  });
}
