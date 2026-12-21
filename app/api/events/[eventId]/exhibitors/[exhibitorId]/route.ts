// app/api/events/[eventId]/exhibitors/[exhibitorId]/route.ts
// 出店者ページ（公開）。認証なしで、出店（kind 'shop'）の店舗情報と
// そのお店の掲載中クーポンを返す。クーポンの可視判定は参拝者向け
// カタログ（coupons/public）と完全に揃える: 有効なものだけ、掲載停止中
// のお店は除き、広告連動クーポンは広告が掲載中の間だけ出す。
// 広告主（kind 'advertiser'）には広告主ページ（/advertisers）が別にある
// ため、ここでは 404 にする。メールアドレス等の非公開項目は返さない。
import { NextResponse } from 'next/server';
import {
  isAdsOptionEnabledForEvent,
  listAdLinkedCouponIds,
  listPublishedAdCouponIds,
} from '@/lib/event-ads';
import {
  getExhibitor,
  listCoupons,
  visibleCatalogCoupons,
} from '@/lib/event-coupon';
import { getEvent } from '@/lib/event-store';
import { appChatVisible } from '@/lib/event-site';
import {
  shopChatAvailable,
  shopOpenChatAvailable,
} from '@/lib/event-chat';
import { getExhibitorChatActive } from '@/lib/event-chat-store';
import { normalizeLocale, pickLocalizedText } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'shop' || exhibitor.billingSuspended) {
    return NextResponse.json(
      { error: 'お店が見つかりません' },
      { status: 404 },
    );
  }
  const event = await getEvent(eventId);
  const { searchParams } = new URL(request.url);
  const locale = normalizeLocale(searchParams.get('lang'), event?.defaultLocale);

  const [allCoupons, adLinkedCouponIds, publishedAdCouponIdsRaw] =
    await Promise.all([
      listCoupons(eventId),
      listAdLinkedCouponIds(eventId),
      listPublishedAdCouponIds(eventId),
    ]);
  // 契約側の広告オプションが無効な間は、広告連動クーポンも出さない。
  const publishedAdCouponIds =
    event && (await isAdsOptionEnabledForEvent(event))
      ? publishedAdCouponIdsRaw
      : new Set<string>();
  const coupons = visibleCatalogCoupons(allCoupons, [exhibitor], event?.couponSettings)
    .filter(
      (coupon) =>
        coupon.exhibitorId === exhibitorId &&
        coupon.active &&
        (!adLinkedCouponIds.has(coupon.id) ||
          publishedAdCouponIds.has(coupon.id)),
    )
    .map((coupon) => ({
      id: coupon.id,
      title:
        pickLocalizedText(coupon.titleI18n, locale, event?.defaultLocale) ||
        coupon.title,
      description:
        pickLocalizedText(
          coupon.descriptionI18n,
          locale,
          event?.defaultLocale,
        ) || coupon.description,
      imageUrl: coupon.imageUrl,
    }));

  const chatSettings = event?.siteSettings.chat;
  const chatActive = chatSettings
    ? await getExhibitorChatActive(eventId, exhibitorId)
    : false;
  return NextResponse.json({
    exhibitor: {
      id: exhibitor.id,
      name: exhibitor.name,
      description: exhibitor.description,
      imageUrl: exhibitor.imageUrl,
      introSections: exhibitor.introSections,
      pageStyle: exhibitor.pageStyle,
      lpPage: exhibitor.lpPage,
    },
    // このお店のチャットの出し方（参拝者画面の入口表示用）。
    chat: chatSettings
      ? {
          visible: appChatVisible(chatSettings),
          inquiryAvailable: shopChatAvailable(chatSettings, chatActive),
          openAvailable: shopOpenChatAvailable(chatSettings, chatActive),
        }
      : { visible: false, inquiryAvailable: false, openAvailable: false },
    coupons,
  });
}
