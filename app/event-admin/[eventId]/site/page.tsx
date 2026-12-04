'use client';

// app/event-admin/[eventId]/site/page.tsx
// Push-taro 初詣 主催者向けの特設サイト設定画面。
// 特設サイト（本家上の公開ページ）の有効化と表示内容（トップ画像・
// トップの説明ブロック・告知・タイムテーブル・地図・お題）を編集し、あわせて
// お題投稿のモデレーション（表示／非表示）を行う。
// 説明ページの編集は別画面（./pages）。保存先はイベントドキュメントの
// siteEnabled / siteSettings（lib/event-site.ts）。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import type { Locale } from '@/lib/i18n';
import { AdminLanguageSelect, useAdminLocale } from '@/components/AdminLocale';
import {
  adminErrorTextStyle,
  adminFeedbackStyle,
  adminPageTitleStyle,
} from '@/components/AdminBrand';
import { adminText, uiText } from '@/lib/ui-text';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import { BlockEditor } from './BlockEditor';
import { LegalSection } from './LegalSection';
import { SeoSection } from './SeoSection';
import { CustomDomainSection } from './CustomDomainSection';
import { ChatSection } from './ChatSection';
import {
  SiteLoginForm,
  siteCardStyle,
  siteContainerStyle,
  siteInputStyle,
  siteLabelStyle,
  sitePrimaryButtonStyle,
  useSiteCallApi,
} from './site-admin-common';
import {
  DEFAULT_SNS_FILTERS,
  MAX_SNS_FILTERS,
  MAX_TIMETABLE_ENTRIES,
} from '@/lib/event-site';
import type {
  SiteBlock,
  SiteNotice,
  SiteSettings,
  SiteTimetableEntry,
} from '@/lib/event-site';

interface ThemePostItem {
  id: string;
  name: string;
  text: string;
  hidden: boolean;
  createdAt: string;
}

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 800,
  marginTop: 28,
  marginBottom: 4,
};

const checkboxLabelStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 14,
  fontWeight: 700,
  marginTop: 12,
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

const THEME_COLOR_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * テーマカラーのプリセット（神社・お寺のページに合う色味）。
 * 先頭の朱がサイト既定色（初詣の赤）。表示ラベルは16進コードを使う。
 */
const SITE_THEME_COLOR_PRESETS = [
  '#d93a2b', // 朱（サイト既定）
  '#2f4a67', // 藍
  '#24365e', // 紺
  '#2e5d43', // 深緑
  '#6f7d3c', // 抹茶
  '#d9a62e', // からし
  '#83406a', // 梅紫
  '#3a3a3a', // 炭
] as const;

export default function EventSiteAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [siteEnabled, setSiteEnabled] = useState(false);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [themeColorHex, setThemeColorHex] = useState('');
  const [posts, setPosts] = useState<ThemePostItem[]>([]);
  const [sitePages, setSitePages] = useState<
    { id: string; title: string }[]
  >([]);
  const [loadMessage, setLoadMessage] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingPostId, setActingPostId] = useState<string | null>(null);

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
      const [settingsData, eventData, postsData, pagesData] =
        await Promise.all([
          callApi(`/api/events/${eventId}/site-settings`),
          callApi(`/api/events/${eventId}`).catch(() => null),
          callApi(`/api/events/${eventId}/site/theme-posts`).catch(() => ({
            posts: [],
          })),
          callApi(`/api/events/${eventId}/site-pages`).catch(() => ({
            pages: [],
          })),
        ]);
      setSiteEnabled(settingsData.siteEnabled === true);
      setSettings(settingsData.siteSettings as SiteSettings);
      setThemeColorHex(
        typeof settingsData.siteSettings?.themeColor === 'string'
          ? settingsData.siteSettings.themeColor
          : '',
      );
      setSitePages(
        ((pagesData.pages as { id?: unknown; title?: unknown }[]) ?? [])
          .filter(
            (p): p is { id: string; title: string } =>
              typeof p?.id === 'string' && typeof p?.title === 'string',
          )
          .map((p) => ({ id: p.id, title: p.title })),
      );
      if (typeof eventData?.event?.name === 'string') {
        setEventName(eventData.event.name);
      }
      setPosts((postsData.posts as ThemePostItem[]) ?? []);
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

  const handleSave = async () => {
    if (!settings) return;
    setBusy(true);
    setSaveMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/site-settings`, {
        method: 'PUT',
        body: JSON.stringify({ siteEnabled, siteSettings: settings }),
      });
      setSiteEnabled(data.siteEnabled === true);
      setSettings(data.siteSettings as SiteSettings);
      setThemeColorHex(
        typeof data.siteSettings?.themeColor === 'string'
          ? data.siteSettings.themeColor
          : '',
      );
      setSaveMessage(adminText(locale, 'siteSaved'));
    } catch (e) {
      setSaveMessage(
        e instanceof Error ? e.message : adminText(locale, 'loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePost = async (post: ThemePostItem) => {
    setActingPostId(post.id);
    try {
      await callApi(`/api/events/${eventId}/site/theme-posts/${post.id}`, {
        method: 'POST',
        body: JSON.stringify({ hidden: !post.hidden }),
      });
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, hidden: !p.hidden } : p)),
      );
    } catch {
      // 失敗時は一覧を読み直して実状態に合わせる
      void loadAll();
    } finally {
      setActingPostId(null);
    }
  };

  if (!authReady) {
    return <main style={siteContainerStyle}>{uiText(locale, 'loading')}</main>;
  }
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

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
          current="⑧"
          locale={locale}
        />
      }
    >
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'sitePageTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'siteIntro')}
      </p>
      {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}

      {settings && (
        <>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 16 }}>
            <label style={{ ...checkboxLabelStyle, marginTop: 0 }}>
              <input
                type="checkbox"
                checked={siteEnabled}
                onChange={(e) => setSiteEnabled(e.target.checked)}
              />
              {adminText(locale, 'siteEnabledLabel')}
            </label>
            <p style={{ marginTop: 14 }}>
              <a
                href={`/event-admin/${eventId}/site/pages`}
                style={{ fontSize: 14, fontWeight: 700, color: '#B3352B' }}
              >
                {adminText(locale, 'sitePagesLink')}
              </a>
            </p>
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'customDomainTitle')}
          </h2>
          <CustomDomainSection
            eventId={eventId}
            locale={locale}
            callApi={callApi}
            siteEnabled={siteEnabled}
          />

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'chatSettingsTitle')}
          </h2>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
            {adminText(locale, 'chatSettingsNote')}
          </p>
          <ChatSection eventId={eventId} locale={locale} callApi={callApi} />

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteThemeColorLabel')}
          </h2>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
            {adminText(locale, 'siteThemeColorNote')}
          </p>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {SITE_THEME_COLOR_PRESETS.map((preset) => {
                const selected = settings.themeColor === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    title={preset}
                    aria-pressed={selected}
                    onClick={() => applyThemeColor(preset)}
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: '50%',
                      backgroundColor: preset,
                      border: selected
                        ? '3px solid #0f172a'
                        : '1px solid rgba(15, 23, 42, 0.25)',
                      boxShadow: selected
                        ? '0 0 0 2px #ffffff inset'
                        : undefined,
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  />
                );
              })}
            </div>
            <div
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-end',
                flexWrap: 'wrap',
                marginTop: 16,
              }}
            >
              <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
                #RRGGBB
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    style={{ ...siteInputStyle, width: 150 }}
                    value={themeColorHex}
                    placeholder="#d93a2b"
                    onChange={(e) => handleThemeColorHexChange(e.target.value)}
                  />
                  <input
                    type="color"
                    value={settings.themeColor ?? '#d93a2b'}
                    onChange={(e) => applyThemeColor(e.target.value)}
                    style={{
                      width: 48,
                      height: 44,
                      padding: 2,
                      border: '1px solid #cbd5e1',
                      borderRadius: 10,
                      backgroundColor: '#ffffff',
                      cursor: 'pointer',
                    }}
                  />
                </span>
              </label>
              {settings.themeColor && (
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() => applyThemeColor(null)}
                >
                  {adminText(locale, 'siteThemeColorResetButton')}
                </button>
              )}
            </div>
            <p style={{ fontSize: 13, color: '#475569', marginTop: 12 }}>
              {settings.themeColor ?? adminText(locale, 'siteThemeColorUnset')}
            </p>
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
            pages={sitePages}
            onChange={(topBlocks: SiteBlock[]) => patch({ topBlocks })}
          />

          <h2 style={sectionTitleStyle}>{adminText(locale, 'siteNoticesLabel')}</h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            {settings.notices.map((notice, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'flex-end',
                  flexWrap: 'wrap',
                  marginTop: i === 0 ? 0 : 10,
                }}
              >
                <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
                  {adminText(locale, 'siteNoticeDateLabel')}
                  <input
                    style={{ ...siteInputStyle, width: 160 }}
                    type="date"
                    value={notice.date}
                    onChange={(e) => {
                      const notices = [...settings.notices];
                      notices[i] = { ...notice, date: e.target.value };
                      patch({ notices });
                    }}
                  />
                </label>
                <label style={{ ...siteLabelStyle, flex: 1, marginBottom: 0, minWidth: 200 }}>
                  {adminText(locale, 'siteNoticeTextLabel')}
                  <input
                    style={siteInputStyle}
                    value={notice.text}
                    onChange={(e) => {
                      const notices = [...settings.notices];
                      notices[i] = { ...notice, text: e.target.value };
                      patch({ notices });
                    }}
                  />
                </label>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() =>
                    patch({
                      notices: settings.notices.filter((_, j) => j !== i),
                    })
                  }
                >
                  {adminText(locale, 'siteRemove')}
                </button>
              </div>
            ))}
            <button
              type="button"
              style={{ ...smallButtonStyle, marginTop: 12 }}
              onClick={() =>
                patch({
                  notices: [
                    ...settings.notices,
                    { date: '', text: '' } as SiteNotice,
                  ],
                })
              }
            >
              {adminText(locale, 'siteAddNotice')}
            </button>
          </section>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'siteTimetableLabel')}
          </h2>
          <p style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
            {adminText(locale, 'siteTimetableNote')}
          </p>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            {settings.timetable.map((entry, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'flex-end',
                  flexWrap: 'wrap',
                  marginTop: i === 0 ? 0 : 10,
                }}
              >
                <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
                  {adminText(locale, 'siteTimetableTimeLabel')}
                  <input
                    style={{ ...siteInputStyle, width: 130 }}
                    type="time"
                    value={entry.time}
                    onChange={(e) => {
                      const timetable = [...settings.timetable];
                      timetable[i] = { ...entry, time: e.target.value };
                      patch({ timetable });
                    }}
                  />
                </label>
                <label style={{ ...siteLabelStyle, flex: 1, marginBottom: 0, minWidth: 160 }}>
                  {adminText(locale, 'siteTimetableTitleLabel')}
                  <input
                    style={siteInputStyle}
                    value={entry.title}
                    onChange={(e) => {
                      const timetable = [...settings.timetable];
                      timetable[i] = { ...entry, title: e.target.value };
                      patch({ timetable });
                    }}
                  />
                </label>
                <label style={{ ...siteLabelStyle, flex: 1, marginBottom: 0, minWidth: 160 }}>
                  {adminText(locale, 'siteTimetableEntryNoteLabel')}
                  <input
                    style={siteInputStyle}
                    value={entry.note ?? ''}
                    onChange={(e) => {
                      const timetable = [...settings.timetable];
                      timetable[i] = { ...entry, note: e.target.value };
                      patch({ timetable });
                    }}
                  />
                </label>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() =>
                    patch({
                      timetable: settings.timetable.filter((_, j) => j !== i),
                    })
                  }
                >
                  {adminText(locale, 'siteRemove')}
                </button>
              </div>
            ))}
            {settings.timetable.length < MAX_TIMETABLE_ENTRIES && (
              <button
                type="button"
                style={{ ...smallButtonStyle, marginTop: 12 }}
                onClick={() =>
                  patch({
                    timetable: [
                      ...settings.timetable,
                      { time: '', title: '', note: '' } as SiteTimetableEntry,
                    ],
                  })
                }
              >
                {adminText(locale, 'siteAddTimetableEntry')}
              </button>
            )}
          </section>

          <h2 style={sectionTitleStyle}>{adminText(locale, 'siteThemeLabel')}</h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label style={{ ...checkboxLabelStyle, marginTop: 0 }}>
              <input
                type="checkbox"
                checked={settings.theme.enabled}
                onChange={(e) =>
                  patch({
                    theme: { ...settings.theme, enabled: e.target.checked },
                  })
                }
              />
              {adminText(locale, 'siteThemeEnabledLabel')}
            </label>
            <label style={{ ...siteLabelStyle, marginTop: 14, marginBottom: 0 }}>
              {adminText(locale, 'siteThemeTitleLabel')}
              <input
                style={siteInputStyle}
                value={settings.theme.title}
                onChange={(e) =>
                  patch({
                    theme: { ...settings.theme, title: e.target.value },
                  })
                }
              />
            </label>
          </section>

          <h2 style={sectionTitleStyle}>{adminText(locale, 'siteSnsTitle')}</h2>
          <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
            <label style={{ ...checkboxLabelStyle, marginTop: 0 }}>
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
              onClick={() => void handleSave()}
              disabled={busy}
              style={{
                ...sitePrimaryButtonStyle,
                opacity: busy ? 0.6 : 1,
              }}
            >
              {adminText(locale, 'siteSave')}
            </button>
            {saveMessage && <p style={adminFeedbackStyle}>{saveMessage}</p>}
          </div>

          <h2 style={sectionTitleStyle}>
            {adminText(locale, 'sitePostsTitle')}
          </h2>
          {posts.length === 0 ? (
            <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
              {adminText(locale, 'sitePostsEmpty')}
            </p>
          ) : (
            posts.map((post) => (
              <article
                key={post.id}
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
                  <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {post.name || adminText(locale, 'siteAnonymousName')}
                  </span>
                  {post.hidden && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#b91c1c',
                        border: '1px solid #fca5a5',
                        borderRadius: 999,
                        padding: '2px 8px',
                      }}
                    >
                      {adminText(locale, 'sitePostHiddenBadge')}
                    </span>
                  )}
                  <span style={{ flex: 1 }} />
                  <button
                    type="button"
                    style={{
                      ...smallButtonStyle,
                      opacity: actingPostId === post.id ? 0.6 : 1,
                    }}
                    disabled={actingPostId === post.id}
                    onClick={() => void handleTogglePost(post)}
                  >
                    {adminText(
                      locale,
                      post.hidden ? 'sitePostShow' : 'sitePostHide',
                    )}
                  </button>
                </div>
                <p
                  style={{
                    fontSize: 14,
                    marginTop: 8,
                    whiteSpace: 'pre-wrap',
                    opacity: post.hidden ? 0.55 : 1,
                  }}
                >
                  {post.text}
                </p>
              </article>
            ))
          )}
        </>
      )}
    </AdminShell>
  );
}
