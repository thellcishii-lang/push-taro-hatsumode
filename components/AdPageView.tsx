'use client';

// components/AdPageView.tsx
// 広告ページ（公開）の描画本体。来場者向けの実ページ
// （app/e/[eventId]/ads/[exhibitorId]/page.tsx）と、広告主側の
// 広告プレビュー（components/ExhibitorProfileSection.tsx）で共用する。
// 以前はプレビュー側に手書きの近似コピーがあって、実ページと
// 見た目がずれていた（見出しが無い・リンクの影が無い・取得ボタンが
// 無い等）ため、描画はここ1か所に統一した。
// 形は特設サイト（本家の広告主ページ）と同じにする: 広告の画像を
// 全幅で敷いたヒーロー（イベント名・広告タイトル・本文を重ねる）→
// 赤帯（広告主名＋イベント名）→ 広告一覧へ戻る → ご案内（本文・
// 公式リンク・付属クーポン）。お店ページ（ShopPageView）と同じく、
// 素朴なカードだけの形への統一は向きが逆だったため、2026-12-08 の
// E2E 指摘でヒーローの形に合わせ直した。
// preview=true のときはプレビュー用: リンクとクーポン取得ボタンは
// たどれない・押せない見た目だけの要素にする。
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  AD_ACCENT,
  CouponClaimButton,
  adCardStyle,
  adContainerStyle,
  type PublicAd,
} from '@/components/AdsPublic';
import { PageBackLink, PageBar, PageHero } from '@/components/PageHero';

const OFFICIAL_LINK_STYLE: React.CSSProperties = {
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
};

export default function AdPageView({
  eventId,
  locale,
  eventName,
  ad,
  loading,
  preview = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  ad: PublicAd | null;
  loading: boolean;
  preview?: boolean;
}) {
  return (
    <main
      style={
        preview ? { ...adContainerStyle, minHeight: 'auto' } : adContainerStyle
      }
    >
      {loading && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {!loading && !ad && (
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
        <>
          <PageHero
            imageUrl={ad.imageUrl}
            sub={eventName}
            title={ad.title || ad.advertiserName}
            description={ad.text}
          />
          <PageBar name={ad.advertiserName} sub={eventName} />
          <PageBackLink
            href={`/e/${eventId}/ads`}
            label={uiText(locale, 'backToAdsList')}
            preview={preview}
          />
          <article style={{ ...adCardStyle, overflow: 'hidden', marginTop: 16 }}>
            <div style={{ padding: '16px 18px' }}>
              <p style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', margin: 0 }}>
                {uiText(locale, 'adsAdvertiser')}:{' '}
                {preview ? (
                  <span style={{ color: AD_ACCENT }}>{ad.advertiserName}</span>
                ) : (
                  <a
                    href={`/e/${eventId}/advertisers/${ad.exhibitorId}`}
                    style={{ color: AD_ACCENT }}
                  >
                    {ad.advertiserName}
                  </a>
                )}
              </p>
              {ad.text && (
                <p style={{ fontSize: 15, margin: '10px 0 0', whiteSpace: 'pre-wrap' }}>
                  {ad.text}
                </p>
              )}
            {preview ? (
              <span style={OFFICIAL_LINK_STYLE}>
                {uiText(locale, 'adAdvertiserPageLink')}
              </span>
            ) : (
              <a
                href={`/e/${eventId}/advertisers/${ad.exhibitorId}`}
                style={OFFICIAL_LINK_STYLE}
              >
                {uiText(locale, 'adAdvertiserPageLink')}
              </a>
            )}
            {ad.linkUrl &&
              (preview ? (
                <span style={OFFICIAL_LINK_STYLE}>
                  {uiText(locale, 'adOfficialLink')}
                </span>
              ) : (
                <a
                  href={ad.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={OFFICIAL_LINK_STYLE}
                >
                  {uiText(locale, 'adOfficialLink')}
                </a>
              ))}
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
                {preview ? (
                  <>
                    <span
                      style={{
                        display: 'block',
                        textAlign: 'center',
                        marginTop: 12,
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '13px 20px',
                        fontWeight: 700,
                        fontSize: 15,
                        backgroundColor: AD_ACCENT,
                        color: '#ffffff',
                        borderRadius: 14,
                        boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
                      }}
                    >
                      🎫 {uiText(locale, 'adClaimButton')}
                    </span>
                    <p style={{ marginTop: 10 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 700, color: '#475569' }}>
                        {uiText(locale, 'adCouponHeading')} →
                      </span>
                    </p>
                  </>
                ) : (
                  <>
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
                  </>
                )}
              </div>
              )}
            </div>
          </article>
        </>
      )}
    </main>
  );
}
