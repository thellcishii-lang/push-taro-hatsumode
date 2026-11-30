'use client';

// app/event-admin/[eventId]/site/pages/page.tsx
// Push-taro 初詣 主催者向けの特設サイト「説明ページ」編集画面。
// 由緒・歴史などのページを作ると、特設サイトのトップにタグが出る。
// ページはタイトル（h1）＋トップ画像＋ブロックの組み合わせで、
// ブロック編集は ../BlockEditor をトップの説明エリアと共用する。
// 保存先は events/{eventId}/sitePages（lib/event-site-pages.ts）。
import { useCallback, useEffect, useState } from 'react';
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
import {
  SiteLoginForm,
  siteCardStyle,
  siteContainerStyle,
  siteInputStyle,
  siteLabelStyle,
  sitePrimaryButtonStyle,
  useSiteCallApi,
} from '../site-admin-common';
import type { SiteBlock } from '@/lib/event-site';

interface SitePageItem {
  id: string;
  title: string;
  topImageUrl: string | null;
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
}

interface PageDraft {
  title: string;
  topImageUrl: string;
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
}

const emptyDraft = (): PageDraft => ({
  title: '',
  topImageUrl: '',
  blocks: [],
  published: false,
  sortOrder: 0,
});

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
  const [loadMessage, setLoadMessage] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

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
      const [pagesData, eventData] = await Promise.all([
        callApi(`/api/events/${eventId}/site-pages`),
        callApi(`/api/events/${eventId}`).catch(() => null),
      ]);
      setPages((pagesData.pages as SitePageItem[]) ?? []);
      if (typeof eventData?.event?.name === 'string') {
        setEventName(eventData.event.name);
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

  if (!authReady) {
    return <main style={siteContainerStyle}>{uiText(locale, 'loading')}</main>;
  }
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

  const patchDraft = (partial: Partial<PageDraft>) =>
    setDraft((prev) => ({ ...prev, ...partial }));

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
      <h1 style={adminPageTitleStyle}>{adminText(locale, 'sitePagesTitle')}</h1>
      <CapWarningBanner locale={locale} />
      <p style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>
        {adminText(locale, 'sitePagesIntro')}
      </p>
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
    </AdminShell>
  );
}
