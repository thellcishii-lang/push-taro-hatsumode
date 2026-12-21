'use client';

// components/ShopPageView.tsx
// お店ページ（公開）の描画本体。来場者向けの実ページ
// （app/e/[eventId]/exhibitors/[exhibitorId]/page.tsx）と、出店者側の
// お店プレビュー（components/ExhibitorProfileSection.tsx）で共用する。
// 形は特設サイト（本家のお店ページ）と同じにする: お店の写真を
// 全幅で敷いたヒーロー（イベント名・店名・紹介文を重ねる）→
// 赤帯（店名＋イベント名）→ お店一覧へ戻る → 紹介セクション →
// クーポン → お店の情報（紹介文の全文とチャット）。
// 2026-12-07 の PR #90 でプレビューと実ページの描画はここに
// 統一したが、その形が「お店側の素朴な形（店名・写真・紹介文を
// 縦に並べるだけ）」だったため参拝者側まで素朴になってしまった。
// 2026-12-08 の E2E 指摘で向きが逆だったと分かり、特設サイトの
// ヒーローの形に合わせ直した。
// preview=true のときはプレビュー用: リンクはたどれない見た目
// だけの要素にする。プレビュー側の都合の部品（「お店ページを
// 見る」の見出し・閉じる・出店者画面に戻る）はこの描画には
// 含めない（出店者画面に戻るボタンは、実ページの呼び出し元が
// 描画の外に置く）。
// クーポンは 2026-12-08 の E2E で参拝者トップと同じタイル式に
// 統一した: 既定は閉じた状態で、タイルを押すと下に展開する
// （件数が増えてもページが縦に伸び放題にならない）。
import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  hasShopLpContent,
  type ExhibitorLpPage,
} from '@/lib/event-lp-page';
import type { AdvertiserPageStyle } from '@/lib/event-coupon';
import { adCardStyle, adContainerStyle } from '@/components/AdsPublic';
import { PageBackLink, PageBar, PageHero } from '@/components/PageHero';
import ShopLpPageView from '@/components/ShopLpPageView';
import {
  redeemEntryTileIconStyle,
  redeemEntryTileStyle,
} from '@/components/redeem-button-styles';

export interface ShopPageExhibitor {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  introSections?: { imageUrl: string | null; text: string }[];
  /** ページの形（ベーシック／LP風）。公開APIが返す。未設定はベーシック。 */
  pageStyle?: AdvertiserPageStyle;
  /** LP風ページのスロット（lib/event-lp-page.ts）。未設定は null。 */
  lpPage?: ExhibitorLpPage | null;
}

export interface ShopPageCoupon {
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
}

export interface ShopPageChatInfo {
  visible: boolean;
  inquiryAvailable: boolean;
  openAvailable: boolean;
}

const CHAT_INQUIRY_STYLE: React.CSSProperties = {
  display: 'block',
  textAlign: 'center',
  backgroundColor: '#19b8a6',
  color: '#ffffff',
  fontSize: 15,
  fontWeight: 800,
  borderRadius: 14,
  padding: '12px 16px',
  textDecoration: 'none',
  boxShadow: '0 4px 14px rgba(25, 184, 166, 0.35)',
};

const CHAT_OPEN_STYLE: React.CSSProperties = {
  display: 'block',
  textAlign: 'center',
  backgroundColor: '#ffffff',
  color: '#0f766e',
  fontSize: 15,
  fontWeight: 800,
  borderRadius: 14,
  padding: '12px 16px',
  textDecoration: 'none',
  border: '2px solid #19b8a6',
  boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
};

export default function ShopPageView({
  eventId,
  locale,
  eventName,
  exhibitor,
  coupons,
  chatInfo,
  loaded,
  preview = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  exhibitor: ShopPageExhibitor | null;
  coupons: ShopPageCoupon[];
  chatInfo: ShopPageChatInfo | null;
  loaded: boolean;
  preview?: boolean;
}) {
  const chatVisible = Boolean(
    chatInfo?.visible && (chatInfo.inquiryAvailable || chatInfo.openAvailable),
  );
  // LP風（本人の選択、またはLPスロットに中身がある）はLP描画へ。
  const isLp =
    exhibitor !== null &&
    (exhibitor.pageStyle === 'lp' || hasShopLpContent(exhibitor.lpPage));
  // クーポンは参拝者トップのセクションタイルと同じ作法で畳む
  // （既定は閉じた状態、タイルを押すと下に展開する）。
  const [couponsOpen, setCouponsOpen] = useState(false);
  return (
    <main
      style={
        preview ? { ...adContainerStyle, minHeight: 'auto' } : adContainerStyle
      }
    >
      {!loaded && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {loaded && !exhibitor && (
        <section style={{ ...adCardStyle, padding: 18, marginTop: 16 }}>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
            {uiText(locale, 'exhibitorPageNotFound')}
          </h2>
        </section>
      )}
      {exhibitor && isLp && (
        <ShopLpPageView
          eventId={eventId}
          locale={locale}
          eventName={eventName}
          exhibitor={exhibitor}
          coupons={coupons}
          chatInfo={chatInfo}
          preview={preview}
        />
      )}
      {exhibitor && !isLp && (
        <>
          <PageHero
            imageUrl={exhibitor.imageUrl}
            sub={eventName}
            title={exhibitor.name}
            description={exhibitor.description}
          />
          <PageBar name={exhibitor.name} sub={eventName} />
          <PageBackLink
            href={`/e/${eventId}`}
            label={uiText(locale, 'backToShopList')}
            preview={preview}
          />

          {(exhibitor.introSections ?? [])
            .filter((section) => section.imageUrl || section.text.trim())
            .map((section, index) => (
              <section key={index} style={{ marginTop: 20 }}>
                {section.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={section.imageUrl}
                    alt=""
                    style={{
                      width: '100%',
                      borderRadius: 16,
                      display: 'block',
                    }}
                  />
                )}
                {section.text && (
                  <p
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.8,
                      whiteSpace: 'pre-wrap',
                      margin: '12px 0 0',
                    }}
                  >
                    {section.text}
                  </p>
                )}
              </section>
            ))}

          {coupons.length === 0 ? (
            <>
              <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 24 }}>
                {uiText(locale, 'exhibitorPageCoupons')}
              </h2>
              <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
                {uiText(locale, 'exhibitorPageNoCoupons')}
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setCouponsOpen((v) => !v)}
                aria-expanded={couponsOpen}
                style={{ ...redeemEntryTileStyle, marginTop: 24 }}
              >
                <span style={redeemEntryTileIconStyle}>🎫</span>
                <span>{uiText(locale, 'exhibitorPageCoupons')}</span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#7c4a42',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {uiText(locale, 'itemsCount', { count: String(coupons.length) })}{' '}
                  {couponsOpen ? '▾' : '▸'}
                </span>
              </button>
              {couponsOpen && coupons.map((coupon) => (
                <section
                  key={coupon.id}
                  style={{ ...adCardStyle, padding: '14px 16px', marginTop: 10 }}
                >
                  {coupon.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coupon.imageUrl}
                      alt=""
                      style={{
                        width: '100%',
                        borderRadius: 10,
                        display: 'block',
                        marginBottom: 10,
                      }}
                    />
                  )}
                  <h3 style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
                    {coupon.title}
                  </h3>
                  {coupon.description && (
                    <p
                      style={{
                        fontSize: 13.5,
                        color: '#475569',
                        lineHeight: 1.7,
                        whiteSpace: 'pre-wrap',
                        margin: '6px 0 0',
                      }}
                    >
                      {coupon.description}
                    </p>
                  )}
                </section>
              ))}
              {couponsOpen && (
                <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
                  {uiText(locale, 'exhibitorPageClaimNote')}
                </p>
              )}
            </>
          )}

          {exhibitor.description && (
            <p
              style={{
                fontSize: 14.5,
                lineHeight: 1.8,
                whiteSpace: 'pre-wrap',
                margin: '24px 0 0',
              }}
            >
              {exhibitor.description}
            </p>
          )}

          {chatVisible && chatInfo && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginTop: 16,
              }}
            >
              {chatInfo.inquiryAvailable &&
                (preview ? (
                  <span style={CHAT_INQUIRY_STYLE}>
                    💬 {uiText(locale, 'chatInquiryToShop')}
                  </span>
                ) : (
                  <a href={`/e/${eventId}/chat`} style={CHAT_INQUIRY_STYLE}>
                    💬 {uiText(locale, 'chatInquiryToShop')}
                  </a>
                ))}
              {chatInfo.openAvailable &&
                (preview ? (
                  <span style={CHAT_OPEN_STYLE}>
                    💬 {uiText(locale, 'chatOpenShopTitle')}
                  </span>
                ) : (
                  <a
                    href={`/e/${eventId}/chat/open/${exhibitor.id}`}
                    style={CHAT_OPEN_STYLE}
                  >
                    💬 {uiText(locale, 'chatOpenShopTitle')}
                  </a>
                ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
