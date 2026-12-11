// app/api/events/[eventId]/coupons/public/route.ts
// 参拝者向けのクーポン一覧・検索。認証なしで閲覧できるが、
// 返すのは有効なクーポンの表示用項目だけ。?q= で会社名・キーワード検索。
// ?lang= があれば、タイトル・説明文をその言語で返す（作成時の自動翻訳を使用）。
// 出店者課金オプションで掲載停止中の出店者のクーポンは、サーバー側で
// 除外してから返す（クライアントに停止中クーポンを渡さない）。
import { NextResponse } from 'next/server';
import {
  isAdsOptionEnabledForEvent,
  listAdLinkedCouponIds,
  listPublishedAdCouponIds,
} from '@/lib/event-ads';
import {
  filterCoupons,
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
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q') ?? '';
  const event = await getEvent(eventId);
  const locale = normalizeLocale(searchParams.get('lang'), event?.defaultLocale);
  const [allCoupons, exhibitors] = await Promise.all([
    listCoupons(eventId),
    listExhibitors(eventId),
  ]);
  // 広告に紐づくクーポンは、広告が掲載中（承認＋入金確認済み）の
  // 間だけ出す。広告の設定変更などで同期が追いつかない場合でも、
  // ここで読み取り時に落とす（lib/event-ads.ts の掲載可否が正本）。
  const [adLinkedCouponIds, publishedAdCouponIdsRaw] = await Promise.all([
    listAdLinkedCouponIds(eventId),
    listPublishedAdCouponIds(eventId),
  ]);
  // 契約側の広告オプションが無効な間は、広告連動クーポンも出さない
  // （広告枠自体が効いていないため、連動クーポンは掲載中でない扱い）。
  const publishedAdCouponIds =
    event && (await isAdsOptionEnabledForEvent(event))
      ? publishedAdCouponIdsRaw
      : new Set<string>();
  const active = visibleCatalogCoupons(allCoupons, exhibitors, event?.couponSettings).filter(
    (coupon) =>
      coupon.active &&
      (!adLinkedCouponIds.has(coupon.id) ||
        publishedAdCouponIds.has(coupon.id)),
  );
  const coupons = filterCoupons(active, query).map((coupon) => ({
    id: coupon.id,
    title:
      pickLocalizedText(coupon.titleI18n, locale, event?.defaultLocale) ||
      coupon.title,
    description:
      pickLocalizedText(coupon.descriptionI18n, locale, event?.defaultLocale) ||
      coupon.description,
    exhibitorName: coupon.exhibitorName,
    exhibitorId: coupon.exhibitorId,
    keywords: coupon.keywords,
    imageUrl: coupon.imageUrl,
  }));
  return NextResponse.json({ coupons });
}
