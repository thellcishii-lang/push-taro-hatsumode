'use client';

// components/ShopLpPageView.tsx
// お店ページのLP風描画（pageStyle: 'lp'、またはLPスロットに中身が
// あるとき）。2026-12-21 の LP モックの意匠で、スロット
// （lib/event-lp-page.ts）を段ごとに描く:
// ヒーロー（写真・店名・キャッチ・価格）→ こだわり3点 → お品書き →
// ストーリー → ギャラリー → 出店情報 → クーポン → チャット →
// フッター＋下部固定バー。
// 空の段は見出しごと出さない（旧データで pageStyle だけ 'lp' の
// 薄いページでも空セクションが出ない）。スロットが何も無いときは
// 紹介文・紹介セクションをLPの地で出す（内容を落とさない）。
// クーポンの取得は参拝者トップ（/e/{eventId}）で行うため、
// クーポンのボタンはそこへのリンクにする（ベーシックと同じ導線）。
// preview=true のときはリンクをたどれない見た目だけの要素にする。
// 見た目は app/globals.css の .lpp-* が担う。
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  hasShopLpContent,
  lpCouponPricePair,
  type LpMenuItem,
} from '@/lib/event-lp-page';
import LpReveal from '@/components/LpReveal';
import type {
  ShopPageChatInfo,
  ShopPageCoupon,
  ShopPageExhibitor,
} from '@/components/ShopPageView';

function fmtYen(locale: Locale, amount: number): string {
  const grouped = amount.toLocaleString('ja-JP');
  return locale === 'en' ? `¥${grouped}` : `${grouped}円`;
}

function fmtAmount(amount: number): string {
  return amount.toLocaleString('ja-JP');
}

// チャットボタンはベーシック（ShopPageView）と同じ見た目・導線。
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

function SectionHead({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="lpp-sec-head">
      <p className="lpp-eyebrow">{eyebrow}</p>
      <h2 className="lpp-sec-title">{title}</h2>
      <div className="lpp-rule" />
    </div>
  );
}

function MenuPrice({ locale, item }: { locale: Locale; item: LpMenuItem }) {
  const { price, couponPrice } = item;
  if (price === null && couponPrice === null) return null;
  if (price !== null && couponPrice !== null && couponPrice < price) {
    return (
      <div className="lpp-menu-price">
        <span className="lpp-price-old">{fmtYen(locale, price)}</span>
        <span className="lpp-price-new lpp-menu-price-now">
          {fmtYen(locale, couponPrice)}
        </span>
        <span className="lpp-menu-off">
          {uiText(locale, 'lpCouponOff', {
            amount: fmtAmount(price - couponPrice),
          })}
        </span>
      </div>
    );
  }
  const shown = price ?? couponPrice;
  if (shown === null) return null;
  return (
    <div className="lpp-menu-price">
      <span className="lpp-price-new lpp-menu-price-now">
        {fmtYen(locale, shown)}
      </span>
    </div>
  );
}

export default function ShopLpPageView({
  eventId,
  locale,
  eventName,
  exhibitor,
  coupons,
  chatInfo,
  preview = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  exhibitor: ShopPageExhibitor;
  coupons: ShopPageCoupon[];
  chatInfo: ShopPageChatInfo | null;
  preview?: boolean;
}) {
  const lp = exhibitor.lpPage ?? null;
  const shop = lp?.shop ?? null;
  const catchCopy = lp?.catchCopy?.trim() || exhibitor.description.trim();
  const points = (shop?.sellingPoints ?? []).filter((p) => p.title.trim());
  const menuItems = shop?.menuItems ?? [];
  const story =
    shop?.story && (shop.story.quote.trim() || shop.story.body.trim())
      ? shop.story
      : null;
  const gallery = shop?.galleryImages ?? [];
  const info = shop?.shopInfo;
  const infoRows: { label: string; value: string }[] = [];
  if (info?.hours.trim())
    infoRows.push({ label: uiText(locale, 'lpHours'), value: info.hours });
  if (info?.location.trim())
    infoRows.push({ label: uiText(locale, 'lpLocation'), value: info.location });
  if (info?.access.trim())
    infoRows.push({ label: uiText(locale, 'lpAccessLabel'), value: info.access });
  if (info?.payment.trim())
    infoRows.push({ label: uiText(locale, 'lpPayment'), value: info.payment });
  if (info?.period.trim())
    infoRows.push({ label: uiText(locale, 'lpPeriodLabel'), value: info.period });

  const pricePair = lpCouponPricePair(menuItems);
  const heroChips = [
    info?.location.trim(),
    info?.period.trim(),
    info?.payment.trim(),
  ].filter((v): v is string => Boolean(v));

  const firstCoupon = coupons[0] ?? null;
  const extraCoupons = coupons.slice(1);
  const chatVisible = Boolean(
    chatInfo?.visible && (chatInfo.inquiryAvailable || chatInfo.openAvailable),
  );
  const thin = !hasShopLpContent(lp);
  const introSections = (exhibitor.introSections ?? []).filter(
    (section) => section.imageUrl || section.text.trim(),
  );
  const showMenuPriceNote = menuItems.some(
    (item) => item.price !== null || item.couponPrice !== null,
  );

  const couponButton = (className: string) =>
    preview ? (
      <span className={className}>{uiText(locale, 'lpCouponUse')}</span>
    ) : (
      <a href={`/e/${eventId}`} className={className}>
        {uiText(locale, 'lpCouponUse')}
      </a>
    );

  return (
    <div className="lpp-root">
      {/* ヒーロー */}
      <header className="lpp-hero">
        {exhibitor.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={exhibitor.imageUrl} alt="" className="lpp-hero-img" />
        )}
        <div className="lpp-hero-shade" />
        {eventName && (
          <div className="lpp-hero-top">
            <span className="lpp-hero-badge">{eventName}</span>
          </div>
        )}
        <div className="lpp-hero-body">
          <LpReveal>
            <h1 className="lpp-hero-title">{exhibitor.name}</h1>
          </LpReveal>
          {catchCopy && (
            <LpReveal delay={1}>
              <p className="lpp-hero-catch">{catchCopy}</p>
            </LpReveal>
          )}
          {heroChips.length > 0 && (
            <LpReveal delay={2}>
              <div className="lpp-hero-meta">
                {heroChips.map((chip, index) => (
                  <span key={index}>{chip}</span>
                ))}
              </div>
            </LpReveal>
          )}
          {pricePair && (
            <LpReveal delay={3}>
              <div className="lpp-hero-price">
                <span className="lpp-hero-price-now">
                  {fmtYen(locale, pricePair.couponPrice)}
                </span>
                {pricePair.price > pricePair.couponPrice && (
                  <>
                    <span className="lpp-hero-price-was">
                      {fmtYen(locale, pricePair.price)}
                    </span>
                    <span className="lpp-hero-price-note">
                      {uiText(locale, 'lpCouponOff', {
                        amount: fmtAmount(
                          pricePair.price - pricePair.couponPrice,
                        ),
                      })}
                    </span>
                  </>
                )}
              </div>
            </LpReveal>
          )}
        </div>
      </header>

      <div className="lpp-backrow">
        {preview ? (
          <span className="lpp-backlink">
            ← {uiText(locale, 'backToShopList')}
          </span>
        ) : (
          <a href={`/e/${eventId}`} className="lpp-backlink">
            ← {uiText(locale, 'backToShopList')}
          </a>
        )}
      </div>

      {/* こだわり3点 */}
      {points.length > 0 && (
        <LpReveal>
          <div
            className="lpp-points"
            style={{ gridTemplateColumns: `repeat(${points.length}, 1fr)` }}
          >
            {points.map((point, index) => (
              <div key={index} className="lpp-point">
                <p className="lpp-point-n">
                  POINT {String(index + 1).padStart(2, '0')}
                </p>
                <p className="lpp-point-t">{point.title}</p>
                {point.text && <p className="lpp-point-s">{point.text}</p>}
              </div>
            ))}
          </div>
        </LpReveal>
      )}

      {/* スロットが薄いとき: 紹介文・紹介セクションを落とさない */}
      {thin && (exhibitor.description.trim() || introSections.length > 0) && (
        <section className="lpp-sec">
          {exhibitor.description.trim() &&
            exhibitor.description.trim() !== catchCopy && (
              <LpReveal>
                <p className="lpp-intro-text">{exhibitor.description}</p>
              </LpReveal>
            )}
          {introSections.map((section, index) => (
            <LpReveal key={index}>
              <div>
                {section.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={section.imageUrl}
                    alt=""
                    className="lpp-intro-img"
                  />
                )}
                {section.text && (
                  <p className="lpp-intro-text">{section.text}</p>
                )}
              </div>
            </LpReveal>
          ))}
        </section>
      )}

      {/* お品書き */}
      {menuItems.length > 0 && (
        <section className="lpp-sec">
          <LpReveal>
            <SectionHead
              eyebrow="MENU"
              title={uiText(locale, 'lpMenuTitle')}
            />
          </LpReveal>
          {menuItems.map((item, index) => (
            <LpReveal key={index}>
              <article className="lpp-menu-item">
                {item.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.imageUrl} alt="" className="lpp-menu-img" />
                )}
                <div className="lpp-menu-body">
                  <h3 className="lpp-menu-name">
                    {item.name}
                    {item.badge && (
                      <span className="lpp-tag">{item.badge}</span>
                    )}
                  </h3>
                  {item.description && (
                    <p className="lpp-menu-desc">{item.description}</p>
                  )}
                  <MenuPrice locale={locale} item={item} />
                </div>
              </article>
            </LpReveal>
          ))}
          {showMenuPriceNote && (
            <LpReveal>
              <p className="lpp-lead lpp-lead--note">
                {uiText(locale, 'lpMenuPriceNote')}
              </p>
            </LpReveal>
          )}
        </section>
      )}

      {/* ストーリー */}
      {story && (
        <section className="lpp-sec lpp-story">
          <LpReveal>
            <SectionHead
              eyebrow="STORY"
              title={uiText(locale, 'lpStoryTitle')}
            />
          </LpReveal>
          {story.imageUrl && (
            <LpReveal>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={story.imageUrl} alt="" className="lpp-story-img" />
            </LpReveal>
          )}
          {story.quote && (
            <LpReveal>
              <blockquote className="lpp-story-quote">{story.quote}</blockquote>
            </LpReveal>
          )}
          {story.body && (
            <LpReveal>
              <p className="lpp-lead">{story.body}</p>
            </LpReveal>
          )}
          {story.ownerName && (
            <LpReveal>
              <p className="lpp-story-owner">{story.ownerName}</p>
            </LpReveal>
          )}
        </section>
      )}

      {/* ギャラリー */}
      {gallery.length > 0 && (
        <section className="lpp-sec">
          <LpReveal>
            <SectionHead
              eyebrow="GALLERY"
              title={uiText(locale, 'lpGalleryTitle')}
            />
          </LpReveal>
          <div className="lpp-gallery">
            {gallery.map((url, index) => (
              <LpReveal
                key={index}
                delay={index === 0 ? 0 : 1}
                className={index === 0 ? 'lpp-gallery-wide' : undefined}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt=""
                  className={
                    index === 0
                      ? 'lpp-gallery-img lpp-gallery-img--wide'
                      : 'lpp-gallery-img'
                  }
                />
              </LpReveal>
            ))}
          </div>
        </section>
      )}

      {/* 出店情報 */}
      {infoRows.length > 0 && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <SectionHead
              eyebrow="INFORMATION"
              title={uiText(locale, 'lpShopInfoTitle')}
            />
          </LpReveal>
          <LpReveal>
            <dl className="lpp-info">
              {infoRows.map((row, index) => (
                <div key={index} className="lpp-info-row">
                  <dt className="lpp-info-dt">{row.label}</dt>
                  <dd className="lpp-info-dd">{row.value}</dd>
                </div>
              ))}
            </dl>
          </LpReveal>
        </section>
      )}

      {/* クーポン */}
      {firstCoupon && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <div className="lpp-coupon-card">
              <p className="lpp-coupon-kicker">HATSUMODE COUPON</p>
              <h3 className="lpp-coupon-title">{firstCoupon.title}</h3>
              {pricePair && (
                <div className="lpp-coupon-price">
                  <span className="lpp-coupon-price-now">
                    {fmtYen(locale, pricePair.couponPrice)}
                  </span>
                  {pricePair.price > pricePair.couponPrice && (
                    <span className="lpp-coupon-price-was">
                      {fmtYen(locale, pricePair.price)}
                    </span>
                  )}
                </div>
              )}
              {firstCoupon.description && (
                <p className="lpp-coupon-terms">{firstCoupon.description}</p>
              )}
              {couponButton('lpp-btn lpp-btn--light')}
            </div>
          </LpReveal>
          {extraCoupons.map((coupon) => (
            <LpReveal key={coupon.id}>
              <div className="lpp-coupon-extra">
                <h3 className="lpp-coupon-extra-title">{coupon.title}</h3>
                {coupon.description && (
                  <p className="lpp-coupon-extra-desc">{coupon.description}</p>
                )}
              </div>
            </LpReveal>
          ))}
        </section>
      )}

      {/* チャット */}
      {chatVisible && chatInfo && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <div className="lpp-chat">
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
          </LpReveal>
        </section>
      )}

      <footer className="lpp-footer">
        <p className="lpp-footer-name">{exhibitor.name}</p>
        {(eventName || info?.location.trim() || info?.period.trim()) && (
          <p className="lpp-footer-sub">
            {[
              eventName,
              info?.location.trim(),
              info?.period.trim(),
            ]
              .filter(Boolean)
              .join('\n')}
          </p>
        )}
      </footer>

      {/* 下部固定バー */}
      {firstCoupon && (
        <div className="lpp-sticky">
          {pricePair && (
            <div className="lpp-sticky-price">
              <p className="lpp-sticky-label">
                {uiText(locale, 'lpCouponPrice')}
              </p>
              {pricePair.price > pricePair.couponPrice && (
                <span className="lpp-price-old">
                  {fmtYen(locale, pricePair.price)}
                </span>
              )}{' '}
              <span className="lpp-price-new lpp-sticky-now">
                {fmtYen(locale, pricePair.couponPrice)}
              </span>
            </div>
          )}
          {couponButton('lpp-btn lpp-btn--coupon')}
        </div>
      )}
    </div>
  );
}
