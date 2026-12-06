'use client';

// app/e/[eventId]/ads/[exhibitorId]/page.tsx
// 広告ページ（公開）。1件の広告の詳細: 画像・タイトル・本文・
// リンクと、付いているクーポン（取得ボタン付き）。
// 掲載が終わった広告は「見つかりません」になる（未承認・未入金の
// 広告は公開APIに出てこないため、ここでも存在しない扱い）。
import { useParams } from 'next/navigation';
import { uiText } from '@/lib/ui-text';
import {
  AD_ACCENT,
  CouponClaimButton,
  adCardStyle,
  adContainerStyle,
  usePublicAds,
} from '@/components/AdsPublic';

export default function AdDetailPage() {
  const params = useParams<{ eventId: string; exhibitorId: string }>();
  const eventId = params.eventId;
  const exhibitorId = params.exhibitorId;
  const { locale, eventName, ads } = usePublicAds(eventId);
  const ad = ads?.find((item) => item.exhibitorId === exhibitorId) ?? null;

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '6px 0 0' }}>
        {uiText(locale, 'adsTitle')}
      </h1>

      {ads === null && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {ads !== null && !ad && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'adNotFoundTitle')}
          </h2>
          <p style={{ fontSize: 14, color: '#475569', margin: '8px 0 0' }}>
            {uiText(locale, 'adNotFoundBody')}
          </p>
        </section>
      )}
      {ad && (
        <article style={{ ...adCardStyle, overflow: 'hidden', marginTop: 16 }}>
          {ad.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={ad.imageUrl}
              alt={ad.title}
              style={{ width: '100%', maxHeight: 260, objectFit: 'cover', display: 'block' }}
            />
          )}
          <div style={{ padding: '16px 18px' }}>
            <p style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', margin: 0 }}>
              {uiText(locale, 'adsAdvertiser')}:{' '}
              <a
                href={`/e/${eventId}/advertisers/${ad.exhibitorId}`}
                style={{ color: AD_ACCENT }}
              >
                {ad.advertiserName}
              </a>
            </p>
            <h2 style={{ fontSize: 20, fontWeight: 800, margin: '8px 0 0' }}>
              {ad.title}
            </h2>
            {ad.text && (
              <p style={{ fontSize: 15, margin: '10px 0 0', whiteSpace: 'pre-wrap' }}>
                {ad.text}
              </p>
            )}
            {ad.linkUrl && (
              <a
                href={ad.linkUrl}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'block',
                  textAlign: 'center',
                  marginTop: 16,
                  padding: '13px 20px',
                  fontWeight: 700,
                  fontSize: 15,
                  backgroundColor: '#ffffff',
                  color: AD_ACCENT,
                  border: `2px solid ${AD_ACCENT}`,
                  borderRadius: 14,
                  textDecoration: 'none',
                  boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
                }}
              >
                {uiText(locale, 'adOfficialLink')}
              </a>
            )}
            {ad.coupon && (
              <div
                style={{
                  marginTop: 18,
                  paddingTop: 16,
                  borderTop: '1px solid #e2e8f0',
                }}
              >
                <h3 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>
                  🎫 {uiText(locale, 'adCouponHeading')}
                </h3>
                <p style={{ fontSize: 15, fontWeight: 700, margin: '8px 0 0' }}>
                  {ad.coupon.title}
                </p>
                {ad.coupon.description && (
                  <p style={{ fontSize: 13.5, color: '#475569', margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
                    {ad.coupon.description}
                  </p>
                )}
                <CouponClaimButton
                  eventId={eventId}
                  couponId={ad.coupon.id}
                  locale={locale}
                />
                <p style={{ marginTop: 10 }}>
                  <a
                    href={`/e/${eventId}/ads/${ad.exhibitorId}/coupon`}
                    style={{ fontSize: 13.5, fontWeight: 700, color: '#475569' }}
                  >
                    {uiText(locale, 'adCouponHeading')} →
                  </a>
                </p>
              </div>
            )}
          </div>
        </article>
      )}

      <p style={{ marginTop: 24 }}>
        <a
          href={`/e/${eventId}/ads`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'adsTitle')}
        </a>
      </p>
    </main>
  );
}
