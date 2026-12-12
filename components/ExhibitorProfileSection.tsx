'use client';

// components/ExhibitorProfileSection.tsx
// 出店者・広告主の「編集パネル」。消込画面の上部タイル
// （お店ページを編集／会社情報を編集）から開く重ね表示で、
// 2026-12-07 の仕様で消込画面の下部に置いていた編集エリアを
// 丸ごとこちらへ移した（消込画面自体には編集エリアを置かない）。
// パネル側は編集フォームを持たず、ボタンに統一する:
// - 出店者: 「AI連携」「お店のプレビュー」の2ボタン。
// - 広告主: 「AI連携」「広告プレビュー」「店舗ページプレビュー」の3ボタン
//   （広告が無い広告主には広告プレビューは出さない）。
// 編集はすべて連携したAIが行い、このパネルは現在の内容の表示
// （プレビュー）と、自分のAIキーの発行だけを行う。
// 広告の状態表示と、出店者の広告編集フォーム（ExhibitorAdSection）も
// このパネルの中に出す（消込画面に編集フォームを直接置かない）。
// プレビューは重ね表示で、上部の切替で「一覧での見え方」と
// 「ページでの見え方」を分けて見られる。
// 「ページでの見え方」は、来場者向けの実ページと共用の描画部品
// （ShopPageView / AdPageView / AdvertiserPageView）に、来場者と
// 同じ公開APIのデータを渡して描く。以前は iframe や手書きの近似
// 描画で実ページと見た目がずれていたため、この形に統一した
// （2026-12-07 の E2E 指摘）。公開APIの内容が取れないときは、
// exhibitor-me の手元データで同じ部品を描く。
// 固定文は lib/ui-text.ts の REDEEM_TEXT（本人の言語で出す）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import type {
  AdvertiserPageStyle,
  EventExhibitor,
  ExhibitorIntroSection,
} from '@/lib/event-coupon';
import { redeemText } from '@/lib/ui-text';
import ExhibitorAiKeySection from '@/components/ExhibitorAiKeySection';
import ExhibitorAdSection from '@/components/ExhibitorAdSection';
import PreviewOverlay from '@/components/PreviewOverlay';
import { AdCard, adCardStyle, type PublicAd } from '@/components/AdsPublic';
import ShopPageView, {
  type ShopPageChatInfo,
  type ShopPageCoupon,
  type ShopPageExhibitor,
} from '@/components/ShopPageView';
import AdPageView from '@/components/AdPageView';
import AdvertiserPageView from '@/components/AdvertiserPageView';
import { redeemEntryButtonStyle } from '@/components/redeem-button-styles';

type CallApi = (path: string, init?: RequestInit) => Promise<unknown>;

const ACCENT = '#B3352B';

interface AdContent {
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  coupon: { title: string; description: string } | null;
}

interface OwnAdState {
  live: AdContent | null;
  pending: AdContent | null;
}

type PreviewKind = 'shop' | 'ad' | 'store' | null;

function FieldRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <p style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {label}
      </p>
      <p
        style={{
          fontSize: 14.5,
          margin: '4px 0 0',
          whiteSpace: 'pre-wrap',
          color: '#0f172a',
        }}
      >
        {value}
      </p>
    </div>
  );
}

function IntroSectionsView({
  sections,
}: {
  sections: ExhibitorIntroSection[];
}) {
  if (sections.length === 0) return null;
  return (
    <div style={{ marginTop: 14 }}>
      {sections.map((section, index) => (
        <div key={index} style={{ marginTop: index === 0 ? 0 : 14 }}>
          {section.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={section.imageUrl}
              alt=""
              style={{
                width: '100%',
                maxHeight: 200,
                objectFit: 'cover',
                borderRadius: 12,
                display: 'block',
              }}
            />
          )}
          {section.text && (
            <p style={{ fontSize: 14.5, margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>
              {section.text}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

export default function ExhibitorProfileSection({
  eventId,
  locale,
  callApi,
  kind,
  onClose,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
  kind: 'shop' | 'advertiser';
  onClose: () => void;
}) {
  const [exhibitor, setExhibitor] = useState<EventExhibitor | null>(null);
  const [ownAd, setOwnAd] = useState<OwnAdState | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewKind>(null);
  const [previewTab, setPreviewTab] = useState('list');
  const [adVariant, setAdVariant] = useState<'pending' | 'live'>('pending');

  const load = useCallback(async () => {
    try {
      const data = (await callApi(`/api/events/${eventId}/exhibitor-me`)) as {
        exhibitor?: EventExhibitor;
      };
      // 旧形式の応答でも落ちないよう、未設定の項目は既定値で補う
      setExhibitor(
        data.exhibitor
          ? {
              ...data.exhibitor,
              introSections: data.exhibitor.introSections ?? [],
              pageStyle: data.exhibitor.pageStyle ?? 'basic',
              company: data.exhibitor.company ?? {
                overview: '',
                address: null,
                url: null,
                email: null,
                phone: null,
              },
            }
          : null,
      );
      if (data.exhibitor?.kind === 'advertiser') {
        try {
          const adData = (await callApi(
            `/api/events/${eventId}/shop-ad`,
          )) as { ad?: OwnAdState };
          if (adData.ad) {
            setOwnAd({
              live: adData.ad.live ?? null,
              pending: adData.ad.pending ?? null,
            });
            setAdVariant(adData.ad.pending ? 'pending' : 'live');
          }
        } catch {
          // 広告の状態が取れなければ広告プレビューは出さない
          setOwnAd(null);
        }
      }
    } catch {
      setExhibitor(null);
    }
  }, [callApi, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  // プレビュー（ページでの見え方）用に、来場者と同じ公開APIの内容を
  // 取る。イベント名はどのプレビューでも使うので共通で持つ。
  // 取れなかった場合は exhibitor-me の手元データで描く（呼び出し側）。
  const [publicEventName, setPublicEventName] = useState('');
  const [shopPublic, setShopPublic] = useState<{
    exhibitor: ShopPageExhibitor;
    coupons: ShopPageCoupon[];
    chatInfo: ShopPageChatInfo | null;
  } | null>(null);
  const [storePublic, setStorePublic] = useState<{
    ad: PublicAd | null;
  } | null>(null);

  const loadPublicEventName = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${eventId}/public`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.event) {
        setPublicEventName(String(data.event.name ?? ''));
      }
    } catch {
      // イベント名が無くてもプレビューは出す
    }
  }, [eventId]);

  const loadShopPublic = useCallback(
    async (exhibitorId: string) => {
      try {
        const res = await fetch(
          `/api/events/${eventId}/exhibitors/${exhibitorId}?lang=${locale}`,
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.exhibitor) {
          setShopPublic({
            exhibitor: data.exhibitor as ShopPageExhibitor,
            coupons: (data.coupons as ShopPageCoupon[]) ?? [],
            chatInfo: (data.chat as ShopPageChatInfo) ?? null,
          });
        }
      } catch {
        // 取れなければ手元データで描く
      }
    },
    [eventId, locale],
  );

  const loadStorePublic = useCallback(
    async (exhibitorId: string) => {
      try {
        const res = await fetch(`/api/events/${eventId}/ads/public`);
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          const found =
            ((data.ads as PublicAd[]) ?? []).find(
              (item) => item.exhibitorId === exhibitorId,
            ) ?? null;
          setStorePublic({ ad: found });
        }
      } catch {
        // 取れなければ手元データで描く
      }
    },
    [eventId],
  );

  const shellTitle = redeemText(
    locale,
    kind === 'advertiser' ? 'advertiserEditLink' : 'profileEditLink',
  );

  if (!exhibitor) {
    // 読み込み中も重ね表示の枠（タイトルと閉じる）だけは先に出す
    return (
      <PreviewOverlay
        title={shellTitle}
        locale={locale}
        tabs={[]}
        activeTab=""
        onTabChange={() => {}}
        onClose={onClose}
      >
        <div />
      </PreviewOverlay>
    );
  }
  const isAdvertiser = exhibitor.kind === 'advertiser';
  const hasAd =
    ownAd !== null && (ownAd.live !== null || ownAd.pending !== null);
  const adContent =
    ownAd === null
      ? null
      : adVariant === 'pending'
        ? (ownAd.pending ?? ownAd.live)
        : (ownAd.live ?? ownAd.pending);
  const notSet = redeemText(locale, 'valueNotSet');

  const changePageStyle = async (pageStyle: AdvertiserPageStyle) => {
    if (exhibitor.pageStyle === pageStyle) return;
    setExhibitor({ ...exhibitor, pageStyle });
    try {
      await callApi(`/api/events/${eventId}/exhibitor-me`, {
        method: 'PATCH',
        body: JSON.stringify({ pageStyle }),
      });
    } catch {
      void load();
    }
  };

  const openPreview = (kind: Exclude<PreviewKind, null>) => {
    setPreviewTab('list');
    setPreview(kind);
    // ページでの見え方は来場者と同じ公開APIの内容で描く
    void loadPublicEventName();
    if (kind === 'shop') void loadShopPublic(exhibitor.id);
    if (kind === 'store') void loadStorePublic(exhibitor.id);
  };

  const buttons = (
    <div
      style={{
        display: 'flex',
        gap: 10,
        flexWrap: 'wrap',
        marginTop: 14,
      }}
    >
      <button
        type="button"
        onClick={() => setAiOpen((open) => !open)}
        style={redeemEntryButtonStyle}
      >
        🤖 {redeemText(locale, 'aiLinkButton')}
      </button>
      {isAdvertiser ? (
        <>
          {hasAd && (
            <button
              type="button"
              onClick={() => openPreview('ad')}
              style={redeemEntryButtonStyle}
            >
              📣 {redeemText(locale, 'adPreviewButton')}
            </button>
          )}
          <button
            type="button"
            onClick={() => openPreview('store')}
            style={redeemEntryButtonStyle}
          >
            🏠 {redeemText(locale, 'storePreviewButton')}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => openPreview('shop')}
          style={redeemEntryButtonStyle}
        >
          👀 {redeemText(locale, 'shopPreviewButton')}
        </button>
      )}
    </div>
  );

  const toPublicAd = (content: AdContent): PublicAd => ({
    exhibitorId: exhibitor.id,
    advertiserName: exhibitor.name,
    kind: exhibitor.kind,
    imageUrl: content.imageUrl,
    title: content.title,
    text: content.text,
    linkUrl: content.linkUrl,
    coupon: content.coupon
      ? {
          id: 'preview',
          title: content.coupon.title,
          description: content.coupon.description,
        }
      : null,
    company: exhibitor.company,
    introSections: exhibitor.introSections,
    pageStyle: exhibitor.pageStyle,
  });

  return (
    <>
      <PreviewOverlay
        title={shellTitle}
        locale={locale}
        tabs={[]}
        activeTab=""
        onTabChange={() => {}}
        onClose={onClose}
      >
        <div
          style={{ padding: '16px 16px 24px', maxWidth: 480, margin: '0 auto' }}
        >
      {buttons}
      {isAdvertiser && (
        <div style={{ marginTop: 16 }}>
          <p style={{ fontSize: 13, fontWeight: 800, margin: 0 }}>
            {redeemText(locale, 'pageStyleTitle')}
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            {(['basic', 'lp'] as AdvertiserPageStyle[]).map((style) => {
              const selected = exhibitor.pageStyle === style;
              return (
                <button
                  key={style}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => void changePageStyle(style)}
                  style={{
                    padding: '8px 18px',
                    borderRadius: 999,
                    border: selected
                      ? `2px solid ${ACCENT}`
                      : '1px solid #cbd5e1',
                    backgroundColor: selected ? '#fdf2f2' : '#ffffff',
                    color: selected ? ACCENT : '#334155',
                    fontWeight: 800,
                    fontSize: 14,
                    cursor: 'pointer',
                  }}
                >
                  {redeemText(
                    locale,
                    style === 'lp' ? 'pageStyleLp' : 'pageStyleBasic',
                  )}
                </button>
              );
            })}
          </div>
          <p style={{ fontSize: 12.5, color: '#64748b', margin: '8px 0 0' }}>
            {redeemText(locale, 'pageStyleNote')}
          </p>
        </div>
      )}
      {aiOpen && (
        <ExhibitorAiKeySection
          eventId={eventId}
          locale={locale}
          callApi={callApi}
          kind={exhibitor.kind}
        />
      )}

      <div
        style={{ marginTop: 16, borderTop: '1px solid #e2e8f0', paddingTop: 4 }}
      >
        <p style={{ fontSize: 12.5, color: '#64748b', margin: '10px 0 0' }}>
          {redeemText(
            locale,
            isAdvertiser
              ? 'profilePreviewNoteAdvertiser'
              : 'profilePreviewNoteShop',
          )}
        </p>
        {isAdvertiser ? (
          <>
            <FieldRow
              label={redeemText(locale, 'companyOverviewLabel')}
              value={exhibitor.company.overview || notSet}
            />
            <FieldRow
              label={redeemText(locale, 'companyAddressLabel')}
              value={exhibitor.company.address ?? notSet}
            />
            <FieldRow
              label={redeemText(locale, 'companyUrlLabel')}
              value={exhibitor.company.url ?? notSet}
            />
            <FieldRow
              label={redeemText(locale, 'companyEmailLabel')}
              value={exhibitor.company.email ?? notSet}
            />
            <FieldRow
              label={redeemText(locale, 'companyPhoneLabel')}
              value={exhibitor.company.phone ?? notSet}
            />
          </>
        ) : (
          <>
            {exhibitor.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={exhibitor.imageUrl}
                alt=""
                style={{
                  width: '100%',
                  maxHeight: 220,
                  objectFit: 'cover',
                  borderRadius: 12,
                  display: 'block',
                  marginTop: 12,
                }}
              />
            )}
            <FieldRow
              label={redeemText(locale, 'profileDescriptionLabel')}
              value={exhibitor.description || notSet}
            />
            <FieldRow
              label={redeemText(locale, 'profileChatCommentLabel')}
              value={exhibitor.chatComment || notSet}
            />
          </>
        )}
        <IntroSectionsView sections={exhibitor.introSections} />
      </div>

          <ExhibitorAdSection
            eventId={eventId}
            locale={locale}
            callApi={callApi}
            kind={isAdvertiser ? 'advertiser' : 'shop'}
          />
        </div>
      </PreviewOverlay>

      {preview === 'shop' && (
        <PreviewOverlay
          title={redeemText(locale, 'previewTitleShop')}
          locale={locale}
          tabs={[
            { id: 'list', label: redeemText(locale, 'shopPreviewListTab') },
            { id: 'page', label: redeemText(locale, 'shopPreviewPageTab') },
          ]}
          activeTab={previewTab}
          onTabChange={setPreviewTab}
          onClose={() => setPreview(null)}
        >
          {previewTab === 'list' ? (
            <div style={{ padding: 16, maxWidth: 480, margin: '0 auto' }}>
              <article style={{ ...adCardStyle, overflow: 'hidden' }}>
                {exhibitor.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={exhibitor.imageUrl}
                    alt=""
                    style={{
                      width: '100%',
                      height: 180,
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                )}
                <div style={{ padding: '14px 16px' }}>
                  <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
                    {exhibitor.name}
                  </h3>
                  {exhibitor.chatComment && (
                    <p
                      style={{ fontSize: 13.5, color: '#475569', margin: '6px 0 0' }}
                    >
                      {exhibitor.chatComment}
                    </p>
                  )}
                  {exhibitor.description && (
                    <p
                      style={{
                        fontSize: 14,
                        color: '#334155',
                        margin: '6px 0 0',
                        display: '-webkit-box',
                        WebkitLineClamp: 3,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {exhibitor.description}
                    </p>
                  )}
                </div>
              </article>
            </div>
          ) : (
            <ShopPageView
              eventId={eventId}
              locale={locale}
              eventName={publicEventName}
              exhibitor={
                shopPublic?.exhibitor ?? {
                  id: exhibitor.id,
                  name: exhibitor.name,
                  description: exhibitor.description,
                  imageUrl: exhibitor.imageUrl,
                  introSections: exhibitor.introSections,
                }
              }
              coupons={shopPublic?.coupons ?? []}
              chatInfo={shopPublic?.chatInfo ?? null}
              loaded
              preview
            />
          )}
        </PreviewOverlay>
      )}

      {preview === 'store' && (
        <PreviewOverlay
          title={redeemText(locale, 'previewTitleStore')}
          locale={locale}
          tabs={[
            { id: 'list', label: redeemText(locale, 'storePreviewListTab') },
            { id: 'page', label: redeemText(locale, 'storePreviewPageTab') },
          ]}
          activeTab={previewTab}
          onTabChange={setPreviewTab}
          onClose={() => setPreview(null)}
        >
          {previewTab === 'list' ? (
            <div style={{ padding: 16, maxWidth: 480, margin: '0 auto' }}>
              <article style={{ ...adCardStyle, overflow: 'hidden' }}>
                {exhibitor.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={exhibitor.imageUrl}
                    alt=""
                    style={{
                      width: '100%',
                      height: 180,
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                )}
                <div style={{ padding: '14px 16px' }}>
                  <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
                    {exhibitor.name}
                  </h3>
                  {exhibitor.company.overview && (
                    <p
                      style={{
                        fontSize: 14,
                        color: '#334155',
                        margin: '6px 0 0',
                        whiteSpace: 'pre-wrap',
                        display: '-webkit-box',
                        WebkitLineClamp: 3,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {exhibitor.company.overview}
                    </p>
                  )}
                </div>
              </article>
            </div>
          ) : (
            <AdvertiserPageView
              eventId={eventId}
              locale={locale}
              eventName={publicEventName}
              ad={
                storePublic?.ad ?? {
                  exhibitorId: exhibitor.id,
                  advertiserName: exhibitor.name,
                  kind: exhibitor.kind,
                  imageUrl: null,
                  title: '',
                  text: '',
                  linkUrl: null,
                  coupon: null,
                  company: exhibitor.company,
                  introSections: exhibitor.introSections,
                }
              }
              loading={false}
              hasLiveAd={storePublic?.ad != null}
              preview
            />
          )}
        </PreviewOverlay>
      )}

      {preview === 'ad' && adContent && (
        <PreviewOverlay
          title={redeemText(locale, 'previewTitleAd')}
          locale={locale}
          tabs={[
            { id: 'list', label: redeemText(locale, 'adPreviewListTab') },
            { id: 'page', label: redeemText(locale, 'adPreviewPageTab') },
          ]}
          activeTab={previewTab}
          onTabChange={setPreviewTab}
          onClose={() => setPreview(null)}
        >
          <div>
            {ownAd && ownAd.live && ownAd.pending && (
              <div
                style={{ padding: '16px 16px 0', maxWidth: 480, margin: '0 auto' }}
              >
                <div style={{ display: 'flex', gap: 8 }}>
                  {(
                    [
                      ['pending', redeemText(locale, 'adPendingTitle')],
                      ['live', redeemText(locale, 'adLiveTitle')],
                    ] as const
                  ).map(([variant, label]) => (
                    <button
                      key={variant}
                      type="button"
                      onClick={() => setAdVariant(variant)}
                      style={{
                        padding: '7px 14px',
                        fontSize: 12.5,
                        fontWeight: 700,
                        borderRadius: 999,
                        border: `1px solid ${adVariant === variant ? ACCENT : '#cbd5e1'}`,
                        backgroundColor:
                          adVariant === variant ? ACCENT : '#ffffff',
                        color: adVariant === variant ? '#ffffff' : '#334155',
                        cursor: 'pointer',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {previewTab === 'list' ? (
              <div style={{ padding: 16, maxWidth: 480, margin: '0 auto' }}>
                <AdCard
                  eventId={eventId}
                  ad={toPublicAd(adContent)}
                  locale={locale}
                  linkless
                />
              </div>
            ) : (
              <AdPageView
                eventId={eventId}
                locale={locale}
                eventName={publicEventName}
                ad={toPublicAd(adContent)}
                loading={false}
                preview
              />
            )}
          </div>
        </PreviewOverlay>
      )}
    </>
  );
}
