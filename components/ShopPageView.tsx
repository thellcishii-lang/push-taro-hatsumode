'use client';

// components/ShopPageView.tsx
// お店ページ（公開）の描画本体。来場者向けの実ページ
// （app/e/[eventId]/exhibitors/[exhibitorId]/page.tsx）と、出店者側の
// お店プレビュー（components/ExhibitorProfileSection.tsx）で共用する。
// 以前はプレビュー側が iframe や手書きカードで別描画していて、
// 実ページと見た目がずれていた（写真が切り取られる・紹介セクションや
// クーポンが出ない等）ため、描画はここ1か所に統一した。
// preview=true のときはプレビュー用: リンクはたどれない見た目だけの
// 要素にし、「消込画面へ戻る」「トップへ戻る」は出さない（プレビューは
// 重ね表示の中で完結させる）。
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adCardStyle, adContainerStyle } from '@/components/AdsPublic';

export interface ShopPageExhibitor {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  introSections?: { imageUrl: string | null; text: string }[];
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
  ownShop = false,
  loaded,
  preview = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  exhibitor: ShopPageExhibitor | null;
  coupons: ShopPageCoupon[];
  chatInfo: ShopPageChatInfo | null;
  ownShop?: boolean;
  loaded: boolean;
  preview?: boolean;
}) {
  return (
    <main
      style={
        preview ? { ...adContainerStyle, minHeight: 'auto' } : adContainerStyle
      }
    >
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>

      {ownShop && !preview && (
        <p style={{ margin: '12px 0 0' }}>
          <a
            href={`/e/${eventId}/redeem`}
            style={{
              display: 'block',
              textAlign: 'center',
              backgroundColor: '#B3352B',
              color: '#ffffff',
              fontSize: 15,
              fontWeight: 800,
              borderRadius: 14,
              padding: '12px 16px',
              textDecoration: 'none',
              boxShadow: '0 4px 14px rgba(179, 53, 43, 0.35)',
            }}
          >
            {uiText(locale, 'backToExhibitor')}
          </a>
        </p>
      )}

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
      {exhibitor && (
        <>
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 0' }}>
            {exhibitor.name}
          </h1>
          {exhibitor.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={exhibitor.imageUrl}
              alt={exhibitor.name}
              style={{
                width: '100%',
                borderRadius: 16,
                marginTop: 12,
                display: 'block',
              }}
            />
          )}
          {exhibitor.description && (
            <p
              style={{
                fontSize: 14.5,
                lineHeight: 1.8,
                whiteSpace: 'pre-wrap',
                margin: '12px 0 0',
              }}
            >
              {exhibitor.description}
            </p>
          )}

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

          {chatInfo?.visible &&
            (chatInfo.inquiryAvailable || chatInfo.openAvailable) && (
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
                    <a
                      href={`/e/${eventId}/chat`}
                      style={CHAT_INQUIRY_STYLE}
                    >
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

          <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 24 }}>
            {uiText(locale, 'exhibitorPageCoupons')}
          </h2>
          {coupons.length === 0 ? (
            <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
              {uiText(locale, 'exhibitorPageNoCoupons')}
            </p>
          ) : (
            <>
              {coupons.map((coupon) => (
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
              <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
                {uiText(locale, 'exhibitorPageClaimNote')}
              </p>
            </>
          )}
        </>
      )}

      {!preview && (
        <p style={{ marginTop: 24 }}>
          <a
            href={`/e/${eventId}`}
            style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
          >
            ← {uiText(locale, 'backToEvent')}
          </a>
        </p>
      )}
    </main>
  );
}
