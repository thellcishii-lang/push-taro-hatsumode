'use client';

// app/e/[eventId]/ads/[exhibitorId]/coupon/page.tsx
// クーポンページ（公開）。広告に付いたクーポンの詳細と取得。
// 取得の実体は通常のクーポンと同じ（coupons/{couponId} への
// claim API）。広告が掲載中の間だけ取得できる（サーバー側でも
// 掲載可否を確認している）。
import { useParams } from 'next/navigation';
import { uiText } from '@/lib/ui-text';
import {
  CouponClaimButton,
  adCardStyle,
  adContainerStyle,
  usePublicAds,
} from '@/components/AdsPublic';

export default function AdCouponPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const { locale, eventName, ads } = usePublicAds(eventId);
  const ad = ads?.find((item) => item.exhibitorId === exhibitorId) ?? null;
  const coupon = ad?.coupon ?? null;

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '6px 0 0' }}>
        🎫 {uiText(locale, 'adCouponHeading')}
      </h1>

      {ads === null && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {ads !== null && !coupon && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'adNotFoundTitle')}
          </h2>
          <p style={{ fontSize: 14, color: '#475569', margin: '8px 0 0' }}>
            {uiText(locale, 'adNotFoundBody')}
          </p>
        </section>
      )}
      {ad && coupon && (
        <section style={{ ...adCardStyle, padding: '18px', marginTop: 16 }}>
          <p style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', margin: 0 }}>
            {uiText(locale, 'adsAdvertiser')}: {ad.advertiserName}
          </p>
          <h2 style={{ fontSize: 19, fontWeight: 800, margin: '8px 0 0' }}>
            {coupon.title}
          </h2>
          {coupon.description && (
            <p style={{ fontSize: 14.5, margin: '10px 0 0', whiteSpace: 'pre-wrap' }}>
              {coupon.description}
            </p>
          )}
          <CouponClaimButton
            eventId={eventId}
            couponId={coupon.id}
            locale={locale}
          />
        </section>
      )}

      <p style={{ marginTop: 24 }}>
        <a
          href={`/e/${eventId}/ads/${exhibitorId}`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'adsTitle')}
        </a>
      </p>
    </main>
  );
}
