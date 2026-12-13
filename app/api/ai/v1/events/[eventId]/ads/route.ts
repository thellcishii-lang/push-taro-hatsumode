// app/api/ai/v1/events/[eventId]/ads/route.ts
// AI編集: 広告を持つ出店者の一覧（申請中・掲載中・入金状態）。
// 管理画面の広告管理（GET /api/events/[eventId]/ads）とまったく同じ
// 内容を返す（並び順・掲載可否の算出は lib/event-ads.ts の
// listAdsForAdmin が正）。広告の設定（有効化・枠数・料金）と契約側の
// 広告オプションの状態も、管理画面と同じく一緒に返す。
// Webhook が届かなかった支払いの Stripe 突き合わせも管理画面と同じく
// 一覧の前に行う（lib/stripe-reconcile.ts）。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import {
  isAdsOptionEnabledForEvent,
  listAdPlacements,
  listAdsForAdmin,
  listAdvertisersForAdmin,
} from '@/lib/event-ads';
import { listAdsApplications } from '@/lib/ads-applications';
import { listShopBillings } from '@/lib/event-billing';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  // Webhook が届かなかった支払いの突き合わせ（管理画面と同じ）。
  const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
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
  return NextResponse.json({
    ads,
    advertisers,
    applications,
    adsApplicationEnabled: guard.event.adsApplicationEnabled,
    // 広告の設定も一緒に返す（管理画面と同じ）
    adsEnabled: guard.event.adsEnabled,
    adsSlots: guard.event.adsSlots,
    adsPrice: guard.event.adsPrice,
    // 契約側の広告オプションの状態。無効な間は広告枠自体が効かない。
    adsOptionEnabled: await isAdsOptionEnabledForEvent(guard.event),
  });
}
