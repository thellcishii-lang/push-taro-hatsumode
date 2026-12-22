'use client';

// app/event-admin/[eventId]/site/pages/page.tsx
// Push-taro 初詣 主催者向けの特設サイト「サイト編集」画面。
// サイトの「構造」を編集する画面: 先頭に公開サイトのプレビューと
// 入り口を置き、説明ページ（タグで開くページ群）、テーマカラー、
// トップ画像・トップの説明ブロック、SNS投稿、地図、主催者ページ、
// 法務、SEO を扱う。
// 運営側（有効化・告知・タイムテーブル・お題・チャット・独自ドメイン）は
// 設定TOP（../page = 特設サイト設定）に分けた。
// 説明ページの保存先は events/{eventId}/sitePages
// （lib/event-site-pages.ts）、構造の保存先は siteSettings
// （lib/event-site.ts、設定TOPと共通。読み込んだ全体を保存し直す）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import {
  adminErrorTextStyle,
  adminFeedbackStyle,
  adminPageTitleStyle,
} from '@/components/AdminBrand';
import { adminText, uiText } from '@/lib/ui-text';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../../AdminNav';
import { BlockEditor } from '../BlockEditor';
import { ThemeColorPopup } from '../ThemeColorPopup';
import { LegalSection } from '../LegalSection';
import { SeoSection } from '../SeoSection';
import {
  SiteLoginForm,
  siteCardStyle,
  siteContainerStyle,
  siteInputStyle,
  siteLabelStyle,
  sitePrimaryButtonStyle,
  useSiteCallApi,
} from '../site-admin-common';
import {
  DEFAULT_SNS_FILTERS,
  MAX_SNS_FILTERS,
} from '@/lib/event-site';
import type {
  SiteBlock,
  SiteColorRequest,
  SiteSettings,
} from '@/lib/event-site';

interface SitePageItem {
  id: string;
  title: string;
  topImageUrl: string | null;
  introImageSide: 'left' | 'right';
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
}

interface PageDraft {
  title: string;
  topImageUrl: string;
  introImageSide: 'left' | 'right';
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
}

const emptyDraft = (): PageDraft => ({
  title: '',
  topImageUrl: '',
  introImageSide: 'left',
  blocks: [],
  published: false,
  sortOrder: 0,
});

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 800,
  marginTop: 28,
  marginBottom: 4,
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const badgeStyle = (color: string): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  color,
  border: `1px solid ${color}`,
  borderRadius: 999,
  padding: '2px 8px',
});

const THEME_COLOR_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

// テーマカラーのプリセット類は、プレビューに重ねる浮動パネル
// （../ThemeColorPopup）側に置く。

/** プレビュー（本家 push-taro.com）との postMessage 契約。 */
const PREVIEW_ORIGIN = 'https://push-taro.com';
const PREVIEW_COLOR_MESSAGE_TYPE = 'push-taro:preview-color';
const PREVIEW_READY_MESSAGE_TYPE = 'push-taro:preview-ready';

export default function EventSitePagesAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [pages, setPages] = useState<SitePageItem[]>([]);
  /** 編集中のページID。新規作成中は 'new'、未選択は null */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PageDraft>(emptyDraft());
  const [siteEnabled, setSiteEnabled] = useState(false);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [themeColorHex, setThemeColorHex] = useState('');
  /** 最後に読み込み／保存したテーマカラー（「元の色に戻す」の戻し先）。 */
  const [savedThemeColor, setSavedThemeColor] = useState<string | null>(null);
  const previewRef = useRef<HTMLIFrameElement | null>(null);
  const themeColorRef = useRef<string | null>(null);
  /** プレビュー欄（テーマカラーの浮動パネルを開いた直後の重ね先）。 */
  const previewSectionRef = useRef<HTMLElement | null>(null);
  /** テーマカラーの浮動パネルの開閉。位置はパネル側の state に持つ。 */
  const [colorPopupOpen, setColorPopupOpen] = useState(false);
  /** 色リクエスト（AIに伝える）の保存中と、保存結果の案内文。 */
  const [colorRequestBusy, setColorRequestBusy] = useState(false);
  const [colorRequestMessage, setColorRequestMessage] = useState('');
  const [loadMessage, setLoadMessage] = useState('');
  const [message, setMessage] = useState('');
  const [structureMessage, setStructureMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [structureBusy, setStructureBusy] = useState(false);

  const callApi = useSiteCallApi(user, locale);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [pagesData, eventData, settingsData] = await Promise.all([
        callApi(`/api/events/${eventId}/site-pages`),
        callApi(`/api/events/${eventId}`).catch(() => null),
        callApi(`/api/events/${eventId}/site-settings`).catch(() => null),
      ]);
      setPages((pagesData.pages as SitePageItem[]) ?? []);
      if (typeof eventData?.event?.name === 'string') {
        setEventName(eventData.event.name);
      }
      if (settingsData?.siteSettings) {
        setSiteEnabled(settingsData.siteEnabled === true);
        setSettings(settingsData.siteSettings as SiteSettings);
        const loadedColor =
          typeof settingsData.siteSettings?.themeColor === 'string'
            ? settingsData.siteSettings.themeColor
            : null;
        setThemeColorHex(loadedColor ?? '');
        setSavedThemeColor(loadedColor);
      }
      setLoadMessage('');
    } catch (e) {
      setLoadMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    }
  }, [user, eventId, callApi, locale]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  const startEdit = (page: SitePageItem) => {
    setEditingId(page.id);
    setDraft({
      title: page.title,
      topImageUrl: page.topImageUrl ?? '',
      introImageSide: page.introImageSide === 'right' ? 'right' : 'left',
      blocks: page.blocks,
      published: page.published,
      sortOrder: page.sortOrder,
    });
    setMessage('');
  };

  const startNew = () => {
    setEditingId('new');
    setDraft({ ...emptyDraft(), sortOrder: pages.length });
    setMessage('');
  };

  const handleSave = async () => {
    if (!editingId) return;
    setBusy(true);
    setMessage('');
    try {
      const body = JSON.stringify({
        title: draft.title,
        topImageUrl: draft.topImageUrl.trim() ? draft.topImageUrl : null,
        introImageSide: draft.introImageSide,
        blocks: draft.blocks,
        published: draft.published,
        sortOrder: draft.sortOrder,
      });
      if (editingId === 'new') {
        const data = await callApi(`/api/events/${eventId}/site-pages`, {
          method: 'POST',
          body,
        });
        setMessage(adminText(locale, 'sitePageCreated'));
        setEditingId((data.page as SitePageItem).id);
      } else {
        await callApi(`/api/events/${eventId}/site-pages/${editingId}`, {
          method: 'PUT',
          body,
        });
        setMessage(adminText(locale, 'sitePageSaved'));
      }
      await loadAll();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (page: SitePageItem) => {
    if (!window.confirm(adminText(locale, 'sitePageDeleteConfirm'))) return;
    setBusy(true);
    setMessage('');
    try {
      await callApi(`/api/events/${eventId}/site-pages/${page.id}`, {
        method: 'DELETE',
      });
      if (editingId === page.id) setEditingId(null);
      setMessage(adminText(locale, 'sitePageDeleted'));
      await loadAll();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  /** サイト設定一式を保存し、画面の state を保存結果にそろえる。 */
  const persistSettings = async (nextSettings: SiteSettings) => {
    const data = await callApi(`/api/events/${eventId}/site-settings`, {
      method: 'PUT',
      body: JSON.stringify({ siteEnabled, siteSettings: nextSettings }),
    });
    setSiteEnabled(data.siteEnabled === true);
    setSettings(data.siteSettings as SiteSettings);
    const savedColor =
      typeof data.siteSettings?.themeColor === 'string'
        ? data.siteSettings.themeColor
        : null;
    setThemeColorHex(savedColor ?? '');
    setSavedThemeColor(savedColor);
  };

  const handleSaveStructure = async () => {
    if (!settings) return;
    setStructureBusy(true);
    setStructureMessage('');
    try {
      await persistSettings(settings);
      setStructureMessage(adminText(locale, 'siteSaved'));
    } catch (e) {
      setStructureMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setStructureBusy(false);
    }
  };

  /**
   * 「AIに伝える」: いま選んでいるテーマカラーを色リクエストとして
   * その場で保存する。保存は設定一式の PUT で行うため、編集中の
   * 他の変更も一緒に保存される（画面下部の保存ボタンと同じ結果）。
   */
  const handleSendColorRequest = async () => {
    if (!settings || !settings.themeColor) return;
    const request: SiteColorRequest = {
      hex: settings.themeColor,
      area: 'theme',
      updatedAt: new Date().toISOString(),
    };
    setColorRequestBusy(true);
    setColorRequestMessage('');
    try {
      await persistSettings({ ...settings, colorRequest: request });
      setColorRequestMessage(adminText(locale, 'siteThemeColorRequestSent'));
    } catch (e) {
      setColorRequestMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setColorRequestBusy(false);
    }
  };

  // --- プレビューへのライブ色送信 ---
  // テーマカラーが変わるたびにプレビュー iframe へ色を送り、サイト側が
  // 保存時と同じ生成で配色を組み直す。保存するまでは表示だけの上書き。
  // 注意: フックは認証の早期リターンより前に置くこと（後ろに置くと
  // ログイン状態が切り替わった再描画でフック数が変わり落ちる）。
  const sendPreviewColor = useCallback(() => {
    previewRef.current?.contentWindow?.postMessage(
      { type: PREVIEW_COLOR_MESSAGE_TYPE, color: themeColorRef.current },
      PREVIEW_ORIGIN,
    );
  }, []);

  useEffect(() => {
    themeColorRef.current = settings?.themeColor ?? null;
    sendPreviewColor();
  }, [settings?.themeColor, sendPreviewColor]);

  // サイト側の準備完了（push-taro:preview-ready）を受けて現在の色を送る。
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== PREVIEW_ORIGIN) return;
      const data = event.data as { type?: unknown } | null;
      if (data?.type === PREVIEW_READY_MESSAGE_TYPE) sendPreviewColor();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [sendPreviewColor]);

  if (!authReady) {
    return <main style={siteContainerStyle}>{uiText(locale, 'loading')}</main>;
  }
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

  const patchDraft = (partial: Partial<PageDraft>) =>
    setDraft((prev) => ({ ...prev, ...partial }));

  const patch = (partial: Partial<SiteSettings>) =>
    setSettings((prev) => (prev ? { ...prev, ...partial } : prev));

  const applyThemeColor = (value: string | null) => {
    patch({ themeColor: value });
    setThemeColorHex(value ?? '');
  };

  const handleThemeColorHexChange = (raw: string) => {
    setThemeColorHex(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      patch({ themeColor: null });
    } else if (THEME_COLOR_HEX_PATTERN.test(trimmed)) {
      patch({ themeColor: trimmed.toLowerCase() });
    }
    // 形式が整うまでは themeColor を変えない（入力途中の文字列で壊さない）
  };

  /** 下部の要約欄から、プレビュー位置まで戻って浮動パネルを開く。 */
  const openColorPopup = () => {
    setColorPopupOpen(true);
    previewSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const siteUrl = `https://push-taro.com/hatsumode/site/${eventId}`;

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={
        <AdminLanguageSelect locale={locale} onChange={setLocale} />
      }
      nav={
        <AdminNav
          eventId={eventId}
          eventName={eventName}
          current="⑦"
          locale={locale}
        />
      }
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'sitePagesTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ marginTop: 10 }}>
        <a
          href={`/event-admin/${eventId}/site`}
          style={{ fontSize: 13.5, fontWeight: 700, color: '#B3352B' }}
        >
          {adminText(locale, 'siteBackToSite')}
        </a>
      </p>
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
      {message && <p style={adminFeedbackStyle}>{message}</p>}

      <h2 style={sectionTitleStyle}>
        {adminText(locale, 'sitePreviewTitle')}
      </h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
        {adminText(locale, 'sitePreviewNote')}
      </p>
      <section
        ref={previewSectionRef}
        style={{
          ...siteCardStyle,
          padding: '16px 20px',
          marginTop: 8,
          position: 'relative',
        }}
      >
        {settings && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              marginBottom: 10,
            }}
          >
            <button
              type="button"
              aria-expanded={colorPopupOpen}
              onClick={() => setColorPopupOpen((open) => !open)}
              style={{
                ...smallButtonStyle,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  backgroundColor: settings.themeColor ?? '#d93a2b',
                  border: '1px solid rgba(15, 23, 42, 0.25)',
                }}
              />
              {adminText(locale, 'siteThemeColorLabel')}
            </button>
          </div>
        )}
        <iframe
          ref={previewRef}
          src={siteUrl}
          title={adminText(locale, 'sitePreviewTitle')}
          loading="lazy"
          onLoad={sendPreviewColor}
          style={{
            width: '100%',
            height: 560,
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            backgroundColor: '#ffffff',
          }}
        />
        <p style={{ marginTop: 14 }}>
          <a
            href={siteUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              ...sitePrimaryButtonStyle,
              display: 'inline-block',
              textDecoration: 'none',
            }}
          >
            {adminText(locale, 'siteOpenSiteButton')}
          </a>
        </p>
        {settings && colorPopupOpen && (
          <ThemeColorPopup
            locale={locale}
            color={settings.themeColor}
            savedColor={savedThemeColor}
            hexValue={themeColorHex}
            onHexChange={handleThemeColorHexChange}
            onApply={applyThemeColor}
            onClose={() => setColorPopupOpen(false)}
            boundsRef={previewSectionRef}
            colorRequest={settings.colorRequest}
            onSendColorRequest={handleSendColorRequest}
            colorRequestBusy={colorRequestBusy}
            colorRequestMessage={colorRequestMessage}
          />
        )}
      </section>

      <h2 style={sectionTitleStyle}>
        {adminText(locale, 'sitePagesHeading')}
      </h2>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
        {adminText(locale, 'sitePagesIntro')}
      </p>

      <div style={{ marginTop: 16 }}>
        <button
          type="button"
          style={sitePrimaryButtonStyle}
          onClick={startNew}
        >
          {adminText(locale, 'sitePageNew')}
        </button>
      </div>

      {pages.length === 0 ? (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {adminText(locale, 'sitePagesEmpty')}
        </p>
      ) : (
        pages.map((page) => (
          <article
            key={page.id}
            style={{ ...siteCardStyle, padding: '12px 16px', marginTop: 10 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontWeight: 800, fontSize: 15 }}>
                {page.title}
              </span>
              {!page.published && (
                <span style={badgeStyle('#64748b')}>
                  {adminText(locale, 'siteDraftBadge')}
                </span>
              )}
              <span style={{ flex: 1 }} />
              <button
                type="button"
                style={smallButtonStyle}
                onClick={() => startEdit(page)}
              >
                {adminText(locale, 'sitePageEdit')}
              </button>
              <button
                type="button"
                style={{
                  ...smallButtonStyle,
                  border: '1px solid #fca5a5',
                  color: '#b91c1c',
                }}
                disabled={busy}
                onClick={() => void handleDelete(page)}
              >
                {adminText(locale, 'sitePageDelete')}
              </button>
            </div>
          </article>
        ))
      )}

      {editingId && (
        <section
          style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 24 }}
        >
          <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
            {adminText(locale, 'sitePageTitleLabel')}
            <input
              style={siteInputStyle}
              value={draft.title}
              onChange={(e) => patchDraft({ title: e.target.value })}
            />
          </label>
          <label style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
            {adminText(locale, 'sitePageTopImageLabel')}
            <input
              style={siteInputStyle}
              value={draft.topImageUrl}
              placeholder="https://"
              onChange={(e) => patchDraft({ topImageUrl: e.target.value })}
            />
          </label>
          <div
            style={{
              display: 'flex',
              gap: 20,
              alignItems: 'center',
              flexWrap: 'wrap',
              marginTop: 14,
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              <input
                type="checkbox"
                checked={draft.published}
                onChange={(e) => patchDraft({ published: e.target.checked })}
              />
              {adminText(locale, 'sitePagePublishedLabel')}
            </label>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              {adminText(locale, 'sitePageSortOrderLabel')}
              <input
                style={{ ...siteInputStyle, width: 90, display: 'inline-block', marginLeft: 8 }}
                type="number"
                min={0}
                value={draft.sortOrder}
                onChange={(e) =>
                  patchDraft({ sortOrder: Number(e.target.value) || 0 })
                }
              />
            </label>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              {adminText(locale, 'sitePageIntroImageSideLabel')}
              <select
                style={{ ...siteInputStyle, width: 90, display: 'inline-block', marginLeft: 8 }}
                value={draft.introImageSide}
                onChange={(e) =>
                  patchDraft({
                    introImageSide: e.target.value === 'right' ? 'right' : 'left',
                  })
                }
              >
                <option value="left">
                  {adminText(locale, 'blockImageSideLeft')}
                </option>
                <option value="right">
                  {adminText(locale, 'blockImageSideRight')}
                </option>
              </select>
            </label>
          </div>

          <div style={{ marginTop: 8 }}>
            <BlockEditor
              blocks={draft.blocks}
              locale={locale}
              pages={pages}
              onChange={(blocks: SiteBlock[]) => patchDraft({ blocks })}
            />
          </div>

          <div style={{ marginTop: 20 }}>
            <button
              onClick={() => void handleSave()}
              disabled={busy}
              style={{ ...sitePrimaryButtonStyle, opacity: busy ? 0.6 : 1 }}
            >
              {adminText(locale, 'siteSave')}
            </button>
          </div>
        </section>
      )}

      {settings && (
        <>
          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteThemeColorLabel')}
          </h2>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
            {adminText(locale, 'siteThemeColorNote')}
          </p>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  backgroundColor: settings.themeColor ?? '#d93a2b',
                  border: '1px solid rgba(15, 23, 42, 0.25)',
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                {settings.themeColor ??
                  adminText(locale, 'siteThemeColorUnset')}
              </span>
              <button
                type="button"
                style={smallButtonStyle}
                onClick={openColorPopup}
              >
                {adminText(locale, 'siteThemeColorEditOnPreview')}
              </button>
            </div>
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteTopVisualLabel')}
          </h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
              {adminText(locale, 'siteTopVisualModeLabel')}
              <select
                style={siteInputStyle}
                value={settings.topVisual.mode}
                onChange={(e) =>
                  patch({
                    topVisual: {
                      ...settings.topVisual,
                      mode: e.target.value === 'scrub' ? 'scrub' : 'single',
                    },
                  })
                }
              >
                <option value="single">
                  {adminText(locale, 'siteTopVisualSingle')}
                </option>
                <option value="scrub">
                  {adminText(locale, 'siteTopVisualScrub')}
                </option>
              </select>
            </label>
            {settings.topVisual.images.map((url, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <label style={{ ...siteLabelStyle, flex: 1, marginBottom: 0 }}>
                  {adminText(locale, 'siteImageUrlLabel')} {i + 1}
                  <input
                    style={siteInputStyle}
                    value={url}
                    placeholder="https://"
                    onChange={(e) => {
                      const images = [...settings.topVisual.images];
                      images[i] = e.target.value;
                      patch({ topVisual: { ...settings.topVisual, images } });
                    }}
                  />
                </label>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() =>
                    patch({
                      topVisual: {
                        ...settings.topVisual,
                        images: settings.topVisual.images.filter(
                          (_, j) => j !== i,
                        ),
                      },
                    })
                  }
                >
                  {adminText(locale, 'siteRemove')}
                </button>
              </div>
            ))}
            {settings.topVisual.images.length <
              (settings.topVisual.mode === 'scrub' ? 7 : 1) && (
              <button
                type="button"
                style={{ ...smallButtonStyle, marginTop: 12 }}
                onClick={() =>
                  patch({
                    topVisual: {
                      ...settings.topVisual,
                      images: [...settings.topVisual.images, ''],
                    },
                  })
                }
              >
                {adminText(locale, 'siteAddImage')}
              </button>
            )}
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteTopBlocksLabel')}
          </h2>
          <BlockEditor
            blocks={settings.topBlocks}
            locale={locale}
            pages={pages}
            onChange={(topBlocks: SiteBlock[]) => patch({ topBlocks })}
          />

          <h2 style={sectionTitleStyle}>{adminText(locale, 'siteSnsTitle')}</h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700,
                marginTop: 0,
              }}
            >
              <input
                type="checkbox"
                checked={settings.snsPostEnabled}
                onChange={(e) => patch({ snsPostEnabled: e.target.checked })}
              />
              {adminText(locale, 'siteSnsEnabledLabel')}
            </label>
            <p style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.7, marginTop: 8 }}>
              {adminText(locale, 'siteSnsNote')}
            </p>
            <span style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
              {adminText(locale, 'siteSnsFiltersLabel')}
            </span>
            {settings.snsFilters.map((filter, index) => (
              <div
                key={index}
                style={{ display: 'flex', gap: 8, alignItems: 'center' }}
              >
                <input
                  style={{ ...siteInputStyle, flex: 1 }}
                  value={filter}
                  onChange={(e) =>
                    patch({
                      snsFilters: settings.snsFilters.map((f, i) =>
                        i === index ? e.target.value : f,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  style={{ ...smallButtonStyle, marginTop: 6 }}
                  onClick={() =>
                    patch({
                      snsFilters: settings.snsFilters.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  {adminText(locale, 'siteSnsFilterRemove')}
                </button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {settings.snsFilters.length < MAX_SNS_FILTERS && (
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() =>
                    patch({ snsFilters: [...settings.snsFilters, ''] })
                  }
                >
                  {adminText(locale, 'siteSnsFilterAdd')}
                </button>
              )}
              <button
                type="button"
                style={smallButtonStyle}
                onClick={() => patch({ snsFilters: [...DEFAULT_SNS_FILTERS] })}
              >
                {adminText(locale, 'siteSnsFiltersReset')}
              </button>
            </div>
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteMapAddressLabel')}
          </h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
              {adminText(locale, 'siteMapAddressLabel')}
              <input
                style={siteInputStyle}
                value={settings.mapAddress}
                onChange={(e) => patch({ mapAddress: e.target.value })}
              />
            </label>
            <label style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
              {adminText(locale, 'siteMapNoteLabel')}
              <input
                style={siteInputStyle}
                value={settings.mapNote}
                onChange={(e) => patch({ mapNote: e.target.value })}
              />
            </label>
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteOrganizerTitle')}
          </h2>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
            {adminText(locale, 'siteOrganizerNote')}
          </p>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
              {adminText(locale, 'siteOrganizerNameLabel')}
              <input
                style={siteInputStyle}
                value={settings.organizerName ?? ''}
                onChange={(e) => patch({ organizerName: e.target.value })}
              />
            </label>
            <label style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
              {adminText(locale, 'siteOrganizerProfileLabel')}
              <textarea
                style={{ ...siteInputStyle, minHeight: 96, resize: 'vertical' }}
                value={settings.organizerProfile ?? ''}
                onChange={(e) => patch({ organizerProfile: e.target.value })}
              />
            </label>
            <label style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
              {adminText(locale, 'siteOrganizerContactLabel')}
              <input
                style={siteInputStyle}
                value={settings.organizerContact ?? ''}
                onChange={(e) => patch({ organizerContact: e.target.value })}
              />
            </label>
          </section>

          <LegalSection
            eventId={eventId}
            legal={settings.legal}
            eventName={eventName}
            mapAddress={settings.mapAddress}
            userEmail={user.email}
            locale={locale}
            callApi={callApi}
            onSaved={(legal) => patch({ legal })}
          />

          <SeoSection
            eventId={eventId}
            seo={settings.seo}
            locale={locale}
            callApi={callApi}
            onSaved={(seo) => patch({ seo })}
          />

          <div style={{ marginTop: 24 }}>
            <button
              onClick={() => void handleSaveStructure()}
              disabled={structureBusy}
              style={{
                ...sitePrimaryButtonStyle,
                opacity: structureBusy ? 0.6 : 1,
              }}
            >
              {adminText(locale, 'siteSave')}
            </button>
            {structureMessage && (
              <p style={adminFeedbackStyle}>{structureMessage}</p>
            )}
          </div>
        </>
      )}
    </AdminShell>
  );
}
