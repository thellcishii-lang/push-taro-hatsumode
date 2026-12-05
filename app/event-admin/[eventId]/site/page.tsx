'use client';

// app/event-admin/[eventId]/site/page.tsx
// Push-taro 初詣 主催者向けの特設サイト設定TOP。
// 特設サイトの「運営」の入り口: 有効化、AI設定への案内、独自ドメイン、
// チャット、告知、タイムテーブル、お題（設定と投稿モデレーション）を置く。
// サイトの「構造」（説明ページ・テーマカラー・トップ画像/ブロック・
// SNS・SEO・法務）は別画面（./pages = サイト編集）に分けた。
// 保存先はイベントドキュメントの siteEnabled / siteSettings
// （lib/event-site.ts）。構造側の項目も同じ siteSettings に入っており、
// この画面は読み込んだ全体をそのまま保存し直す（構造側の値を壊さない）。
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
import { MAX_TIMETABLE_ENTRIES } from '@/lib/event-site';
import type {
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

const entranceLinkStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 700,
  color: '#B3352B',
};

export default function EventSiteAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [siteEnabled, setSiteEnabled] = useState(false);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [posts, setPosts] = useState<ThemePostItem[]>([]);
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
      const [settingsData, eventData, postsData] = await Promise.all([
        callApi(`/api/events/${eventId}/site-settings`),
        callApi(`/api/events/${eventId}`).catch(() => null),
        callApi(`/api/events/${eventId}/site/theme-posts`).catch(() => ({
          posts: [],
        })),
      ]);
      setSiteEnabled(settingsData.siteEnabled === true);
      setSettings(settingsData.siteSettings as SiteSettings);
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
                href={`/event-admin/${eventId}/ai`}
                style={entranceLinkStyle}
              >
                {adminText(locale, 'siteAiEntranceLink')}
              </a>
            </p>
            <p style={{ marginTop: 10 }}>
              <a
                href={`/event-admin/${eventId}/site/pages`}
                style={entranceLinkStyle}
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
