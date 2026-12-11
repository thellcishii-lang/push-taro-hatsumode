// app/api/events/[eventId]/site/coupons/route.ts
// 特設サイト（本家）に出すクーポン一覧。認証なし。
// 可視判定は参拝者向けカタログ（coupons/public）と完全に揃える:
// 有効なクーポンだけ、掲載停止中の出店者のものは除き、広告連動
// クーポンは広告が掲載中の間だけ出す。取得（claim）はアプリ側で
// 行うため、ここは表示用の項目だけを返す。
// 特設サイトが無効なイベントでは 404。
import { NextResponse } from 'next/server';
import {
  isAdsOptionEnabledForEvent,
  listAdLinkedCouponIds,
  listPublishedAdCouponIds,
} from '@/lib/event-ads';
import {
  listCoupons,
  listExhibitors,
  visibleCatalogCoupons,
} from '@/lib/event-coupon';
import { getEvent } from '@/lib/event-store';
import { normalizeLocale, pickLocalizedText } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event || !event.siteEnabled) {
    return NextResponse.json(
      { error: '特設サイトが見つかりません' },
      { status: 404 },
    );
  }
  const { searchParams } = new URL(request.url);
  const locale = normalizeLocale(searchParams.get('lang'), event.defaultLocale);
  const [allCoupons, exhibitors] = await Promise.all([
    listCoupons(eventId),
    listExhibitors(eventId),
  ]);
  const [adLinkedCouponIds, publishedAdCouponIdsRaw] = await Promise.all([
    listAdLinkedCouponIds(eventId),
    listPublishedAdCouponIds(eventId),
  ]);
  // 契約側の広告オプションが無効な間は、広告連動クーポンも出さない。
  const publishedAdCouponIds = (await isAdsOptionEnabledForEvent(event))
    ? publishedAdCouponIdsRaw
    : new Set<string>();
  const coupons = visibleCatalogCoupons(allCoupons, exhibitors, event.couponSettings)
    .filter(
      (coupon) =>
        coupon.active &&
        (!adLinkedCouponIds.has(coupon.id) ||
          publishedAdCouponIds.has(coupon.id)),
    )
    .map((coupon) => ({
      id: coupon.id,
      title:
        pickLocalizedText(coupon.titleI18n, locale, event.defaultLocale) ||
        coupon.title,
      description:
        pickLocalizedText(
          coupon.descriptionI18n,
          locale,
          event.defaultLocale,
        ) || coupon.description,
      exhibitorName: coupon.exhibitorName,
      exhibitorId: coupon.exhibitorId,
      imageUrl: coupon.imageUrl,
    }));
  return NextResponse.json({ coupons });
}
