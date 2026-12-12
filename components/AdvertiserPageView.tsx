'use client';

// components/AdvertiserPageView.tsx
// 広告主ページ（公開）の描画本体。来場者向けの実ページ
// （app/e/[eventId]/advertisers/[exhibitorId]/page.tsx）と、広告主側の
// 広告主ページプレビュー（components/ExhibitorProfileSection.tsx）で
// 共用する。以前はプレビュー側が iframe で別描画していて、実ページと
// 見た目がずれていたため、描画はここ1か所に統一した。
// preview=true のときはプレビュー用: リンクはたどれない見た目だけの
// 要素にする。掲載中の広告が無い広告主でも、会社情報と紹介
// セクションのプレビューは見られるよう、hasLiveAd=false のときは
// 広告ブロックだけを省いて「見つかりません」は出さない。
// 形は特設サイト（本家の広告主ページ）と同じにする: 広告の画像を
// 全幅で敷いたヒーロー（イベント名・広告主名・会社概要を重ねる）→
// 赤帯（広告主名＋イベント名）→ 広告一覧へ戻る → 広告・会社情報・
// 紹介セクション。お店ページ（ShopPageView）と同じく、素朴な形への
// 統一は向きが逆だったため、2026-12-08 の E2E 指摘でヒーローの形に
// 合わせ直した。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '@/lib/i18n';
import { redeemText, uiText } from '@/lib/ui-text';
import {
  AdCard,
  adCardStyle,
  adContainerStyle,
  type PublicAd,
} from '@/components/AdsPublic';
import { PageBackLink, PageBar, PageHero } from '@/components/PageHero';

/** LP風の段の出し方: スクロールで画面に入ったらふわっと出す。 */
function LpReveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={`advertiser-lp-reveal${visible ? ' is-visible' : ''}`}
    >
      {children}
    </div>
  );
}

const COMPANY_LINK_STYLE: React.CSSProperties = {
  color: '#B3352B',
  fontWeight: 700,
  wordBreak: 'break-all',
};

export default function AdvertiserPageView({
  eventId,
  locale,
  eventName,
  ad,
  loading,
  preview = false,
  hasLiveAd = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  ad: PublicAd | null;
  loading: boolean;
  preview?: boolean;
  hasLiveAd?: boolean;
}) {
  const showAdsBlock = preview ? hasLiveAd && ad !== null : ad !== null;
  // LP風（広告主本人の選択）だけ動きを付ける。ベーシックは今まで通り。
  const lp = ad?.pageStyle === 'lp';
  const wrap = (node: ReactNode, key?: number) =>
    lp ? <LpReveal key={key}>{node}</LpReveal> : node;
  return (
    <main
      style={
        preview ? { ...adContainerStyle, minHeight: 'auto' } : adContainerStyle
      }
    >
      {ad && (
        <>
          <div
            className={lp ? 'advertiser-lp-hero' : undefined}
            style={lp ? { overflow: 'hidden' } : undefined}
          >
            <PageHero
              imageUrl={ad.imageUrl}
              sub={eventName}
              title={ad.advertiserName}
              description={ad.company?.overview ?? ''}
            />
          </div>
          <PageBar name={ad.advertiserName} sub={eventName} />
          <PageBackLink
            href={`/e/${eventId}/ads`}
            label={uiText(locale, 'backToAdsList')}
            preview={preview}
          />
        </>
      )}

      {loading && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {!loading && !ad && !preview && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'adNotFoundTitle')}
          </h2>
          <p style={{ fontSize: 14, color: '#475569', margin: '8px 0 0' }}>
            {uiText(locale, 'adNotFoundBody')}
          </p>
        </section>
      )}
      {showAdsBlock &&
        ad &&
        wrap(
          <>
            <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 22 }}>
              {uiText(locale, 'advertiserPageAds')}
            </h2>
            <AdCard
              eventId={eventId}
              ad={ad}
              locale={locale}
              linkless={preview}
            />
          </>,
        )}

      {ad?.company &&
        (ad.company.overview ||
          ad.company.address ||
          ad.company.url ||
          ad.company.email ||
          ad.company.phone) &&
        wrap(
          <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>
              {redeemText(locale, 'companySectionTitle')}
            </h2>
            {ad.company.overview && (
              <p
                style={{
                  fontSize: 14.5,
                  margin: '10px 0 0',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.7,
                }}
              >
                {ad.company.overview}
              </p>
            )}
            {ad.company.address && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyAddressLabel')}
                </span>
                <br />
                {ad.company.address}
              </p>
            )}
            {ad.company.url && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyUrlLabel')}
                </span>
                <br />
                {preview ? (
                  <span style={COMPANY_LINK_STYLE}>{ad.company.url}</span>
                ) : (
                  <a
                    href={ad.company.url}
                    target="_blank"
                    rel="noreferrer"
                    style={COMPANY_LINK_STYLE}
                  >
                    {ad.company.url}
                  </a>
                )}
              </p>
            )}
            {ad.company.email && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyEmailLabel')}
                </span>
                <br />
                {preview ? (
                  <span style={COMPANY_LINK_STYLE}>{ad.company.email}</span>
                ) : (
                  <a href={`mailto:${ad.company.email}`} style={COMPANY_LINK_STYLE}>
                    {ad.company.email}
                  </a>
                )}
              </p>
            )}
            {ad.company.phone && (
              <p style={{ fontSize: 14, margin: '12px 0 0' }}>
                <span style={{ fontWeight: 700, color: '#64748b', fontSize: 12.5 }}>
                  {redeemText(locale, 'companyPhoneLabel')}
                </span>
                <br />
                {preview ? (
                  <span style={{ color: '#B3352B', fontWeight: 700 }}>
                    {ad.company.phone}
                  </span>
                ) : (
                  <a
                    href={`tel:${ad.company.phone}`}
                    style={{ color: '#B3352B', fontWeight: 700 }}
                  >
                    {ad.company.phone}
                  </a>
                )}
              </p>
            )}
          </section>,
        )}

      {ad && ad.introSections && ad.introSections.length > 0 && (
        <section style={{ marginTop: 16 }}>
          {ad.introSections.map((section, index) =>
            wrap(
              <article
              key={index}
              style={{ ...adCardStyle, overflow: 'hidden', marginTop: index === 0 ? 0 : 14 }}
            >
              {section.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={section.imageUrl}
                  alt=""
                  style={{ width: '100%', maxHeight: 240, objectFit: 'cover', display: 'block' }}
                />
              )}
              {section.text && (
                <p
                  style={{
                    fontSize: 14.5,
                    margin: 0,
                    padding: '14px 16px',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.7,
                  }}
                >
                  {section.text}
                </p>
              )}
              </article>,
              index,
            ),
          )}
        </section>
      )}
    </main>
  );
}
