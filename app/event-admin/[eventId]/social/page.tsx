'use client';

// app/event-admin/[eventId]/social/page.tsx
// Push-taro 初詣 主催者向けの SNS AI連携画面。
// 投稿作成フォーム（本文＋写真最大4枚）から主催者が直接キューに
// 入れられるほか、「お題」への参拝者の投稿が自動で入ったキューを
// 一覧し（投稿待ち／投稿済み／見送り）、見送り・削除を行う。
// 手動作成は snsPostEnabled の対象外（町おこしと同じ。お題の自動
// 投入だけが対象）。実際の SNS 投稿は製品では行わず、主催者自身の
// Muse がキュー確認 API を叩いて朝・昼・夜に半自動で行う。
// 接続は AI設定（AI編集キー）に一本化（2026-12-05）: AI編集キーでも
// キュー確認ができるため、AI設定で接続済みの場合はこの画面での接続は
// 不要。この画面の連携URLは、SNS 用にだけ Muse を繋ぐ場合の
// 予備の経路として残す（2026-12-25 石井さん: キー表示ではなく
// AI連携と同じURL発行の形に変更）。
// 案内は連携URLの本文に入っているため、画面には連携URLだけを
// 発行直後に表示し、コピーしたら消す。AI への指示文はこの画面には
// 表示しない（プロンプトは表に出さない）。
import { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  SiteLoginForm,
  siteCardStyle,
  siteContainerStyle,
  sitePrimaryButtonStyle,
  useSiteCallApi,
} from '../site/site-admin-common';
import type { SocialDestination, SocialPostStatus } from '@/lib/event-social';
import { resolveAppOrigin } from '@/lib/app-origin';
import { buildAiConnectUrl } from '@/lib/event-ai-edit-guide';

interface SocialPostItem {
  id: string;
  text: string;
  photoUrls: string[];
  authorName: string;
  status: SocialPostStatus;
  postedUrl: string | null;
  postedAt: string | null;
  createdAt: string;
  destinations: SocialDestination[];
}

interface QueueKeyItem {
  id: string;
  createdAt: string;
  revokedAt: string | null;
}

interface AiEditKeyItem {
  id: string;
  revoked: boolean;
}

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

const formLabelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

const textareaStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
  minHeight: 110,
  resize: 'vertical',
};

const statusBadgeStyle = (status: SocialPostStatus): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  padding: '3px 9px',
  borderRadius: 999,
  backgroundColor:
    status === 'posted' ? '#dcfce7' : status === 'skipped' ? '#e2e8f0' : '#fef3c7',
  color: status === 'posted' ? '#166534' : status === 'skipped' ? '#475569' : '#92400e',
});

export default function EventSocialAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [posts, setPosts] = useState<SocialPostItem[]>([]);
  const [snsPostEnabled, setSnsPostEnabled] = useState(false);
  const [snsFilters, setSnsFilters] = useState<string[]>([]);
  const [keys, setKeys] = useState<QueueKeyItem[]>([]);
  const [hasAiConnection, setHasAiConnection] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [loadMessage, setLoadMessage] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingPostId, setActingPostId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [postText, setPostText] = useState('');
  const [draftPhotoUrls, setDraftPhotoUrls] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [creatingPost, setCreatingPost] = useState(false);
  const [photoMessage, setPhotoMessage] = useState('');
  const [createMessage, setCreateMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
      const [postsData, keysData, aiKeysData, eventData] = await Promise.all([
        callApi(`/api/events/${eventId}/social-posts`),
        callApi(`/api/events/${eventId}/social-queue-keys`).catch(() => ({
          keys: [],
        })),
        callApi(`/api/events/${eventId}/ai-edit-keys`).catch(() => ({
          keys: [],
        })),
        callApi(`/api/events/${eventId}`).catch(() => null),
      ]);
      setPosts((postsData.posts as SocialPostItem[]) ?? []);
      setSnsPostEnabled(postsData.snsPostEnabled === true);
      setSnsFilters(
        Array.isArray(postsData.snsFilters)
          ? (postsData.snsFilters as string[])
          : [],
      );
      setKeys((keysData.keys as QueueKeyItem[]) ?? []);
      const aiKeys = (aiKeysData.keys as AiEditKeyItem[]) ?? [];
      setHasAiConnection(aiKeys.some((key) => !key.revoked));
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

  const handlePhotoSelected = async (files: FileList | null) => {
    if (!files || files.length === 0 || !user) return;
    setPhotoMessage('');
    const selected = Array.from(files);
    if (draftPhotoUrls.length + selected.length > 4) {
      setPhotoMessage(adminText(locale, 'socialPhotoLimit'));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setUploadingPhoto(true);
    try {
      const idToken = await user.getIdToken();
      const uploaded: string[] = [];
      for (const file of selected) {
        const form = new FormData();
        form.append('file', file);
        const res = await fetch(`/api/events/${eventId}/social-posts/photo`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data.error ?? adminText(locale, 'socialPhotoUploadFailed'),
          );
        }
        uploaded.push(data.url as string);
      }
      setDraftPhotoUrls((current) => [...current, ...uploaded].slice(0, 4));
    } catch (e) {
      setPhotoMessage(
        e instanceof Error
          ? e.message
          : adminText(locale, 'socialPhotoUploadFailed'),
      );
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreatePost = async () => {
    setCreatingPost(true);
    setCreateMessage('');
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/social-posts`, {
        method: 'POST',
        body: JSON.stringify({ text: postText, photoUrls: draftPhotoUrls }),
      });
      if (data.post) {
        const created = data.post as SocialPostItem;
        setPosts((current) => [
          { ...created, destinations: created.destinations ?? [] },
          ...current,
        ]);
      }
      setPostText('');
      setDraftPhotoUrls([]);
      setCreateMessage(adminText(locale, 'socialCreated'));
    } catch (e) {
      setCreateMessage(
        e instanceof Error ? e.message : adminText(locale, 'socialCreateFailed'),
      );
    } finally {
      setCreatingPost(false);
    }
  };

  const handleSkip = async (post: SocialPostItem) => {
    setActingPostId(post.id);
    setError('');
    try {
      await callApi(
        `/api/events/${eventId}/social-posts/${post.id}`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'skip' }),
        },
      );
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, status: 'skipped' as const } : p,
        ),
      );
    } catch {
      setError(adminText(locale, 'socialSkipFailed'));
      void loadAll();
    } finally {
      setActingPostId(null);
    }
  };

  const handleDelete = async (post: SocialPostItem) => {
    if (!window.confirm(adminText(locale, 'socialConfirmDelete'))) return;
    setActingPostId(post.id);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/social-posts/${post.id}`, {
        method: 'DELETE',
      });
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
    } catch {
      setError(adminText(locale, 'socialDeleteFailed'));
      void loadAll();
    } finally {
      setActingPostId(null);
    }
  };

  const handleIssueKey = async () => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/social-queue-keys`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setIssuedToken(
        typeof data.connectToken === 'string' ? data.connectToken : null,
      );
      setFeedback(adminText(locale, 'socialKeyIssued'));
      void loadAll();
    } catch {
      setError(adminText(locale, 'socialKeyIssueFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (key: QueueKeyItem) => {
    if (!window.confirm(adminText(locale, 'socialConfirmRevokeKey'))) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/social-queue-keys`, {
        method: 'DELETE',
        body: JSON.stringify({ keyId: key.id }),
      });
      void loadAll();
    } catch {
      setError(adminText(locale, 'socialRevokeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const connectionUrl =
    issuedToken && typeof window !== 'undefined'
      ? buildAiConnectUrl(resolveAppOrigin(), issuedToken)
      : null;

  const handleCopyUrl = async () => {
    if (!connectionUrl) return;
    try {
      await navigator.clipboard.writeText(connectionUrl);
      setIssuedToken(null);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボードが使えない環境では表示を残し、手でコピーしてもらう
    }
  };

  const statusLabel = (status: SocialPostStatus) =>
    status === 'posted'
      ? adminText(locale, 'socialStatusPosted')
      : status === 'skipped'
        ? adminText(locale, 'socialStatusSkipped')
        : adminText(locale, 'socialStatusQueued');

  if (!authReady) {
    return <main style={siteContainerStyle}>{uiText(locale, 'loading')}</main>;
  }

  if (!user) {
    return (
      <SiteLoginForm locale={locale} onLocaleChange={setLocale} />
    );
  }

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={<AdminNav eventId={eventId} eventName={eventName} current="⑩" locale={locale} />}
    >
      <h1 style={adminPageTitleStyle}>
        {adminText(locale, 'socialPageTitle')}
      </h1>
      <CapWarningBanner locale={locale} />
        {loadMessage && <p style={adminErrorTextStyle}>{loadMessage}</p>}
        <p style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.7 }}>
          {adminText(locale, 'socialIntro')}
        </p>
        {!snsPostEnabled && (
          <p
            style={{
              fontSize: 13.5,
              color: '#92400e',
              backgroundColor: '#fef3c7',
              borderRadius: 12,
              padding: '10px 14px',
              lineHeight: 1.7,
            }}
          >
            {adminText(locale, 'socialDisabledNote')}
          </p>
        )}

        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'socialCreateTitle')}
        </h2>
        <section style={{ ...siteCardStyle, padding: '14px 18px', marginTop: 8 }}>
          <label style={formLabelStyle}>
            {adminText(locale, 'socialTextLabel')}
            <textarea
              style={textareaStyle}
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              placeholder={adminText(locale, 'socialTextPlaceholder')}
              maxLength={2200}
            />
          </label>
          <p style={{ fontSize: 13, fontWeight: 600, margin: '4px 0 8px' }}>
            {adminText(locale, 'socialPhotosLabel')}
          </p>
          {draftPhotoUrls.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              {draftPhotoUrls.map((url) => (
                <span
                  key={url}
                  style={{ position: 'relative', display: 'inline-block' }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt=""
                    style={{
                      width: 84,
                      height: 84,
                      objectFit: 'cover',
                      borderRadius: 10,
                      border: '1px solid #e2e8f0',
                      display: 'block',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraftPhotoUrls((current) =>
                        current.filter((item) => item !== url),
                      )
                    }
                    style={{
                      ...smallButtonStyle,
                      padding: '2px 8px',
                      fontSize: 11.5,
                      marginTop: 4,
                      width: '100%',
                    }}
                  >
                    {adminText(locale, 'socialPhotoRemoveButton')}
                  </button>
                </span>
              ))}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            hidden
            onChange={(e) => void handlePhotoSelected(e.target.files)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingPhoto || draftPhotoUrls.length >= 4}
            style={smallButtonStyle}
          >
            {adminText(locale, 'socialAddPhotoButton')}
          </button>
          {photoMessage && <p style={adminErrorTextStyle}>{photoMessage}</p>}
          <div style={{ marginTop: 16 }}>
            <button
              type="button"
              onClick={() => void handleCreatePost()}
              disabled={creatingPost || !postText.trim()}
              style={{
                ...sitePrimaryButtonStyle,
                opacity: creatingPost || !postText.trim() ? 0.6 : 1,
              }}
            >
              {adminText(locale, 'socialCreateButton')}
            </button>
            {createMessage && (
              <p style={{ fontSize: 13.5, color: '#334155', marginTop: 10 }}>
                {createMessage}
              </p>
            )}
          </div>
        </section>

        <h2 style={sectionTitleStyle}>{adminText(locale, 'socialListTitle')}</h2>
        {posts.length === 0 ? (
          <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
            {adminText(locale, 'socialEmpty')}
          </p>
        ) : (
          posts.map((post) => (
            <article
              key={post.id}
              style={{ ...siteCardStyle, padding: '14px 18px', marginTop: 10 }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span style={statusBadgeStyle(post.status)}>
                  {statusLabel(post.status)}
                </span>
                <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                  {post.authorName}
                </span>
                <span style={{ fontSize: 12, color: '#64748b' }}>
                  {post.createdAt}
                </span>
                <span style={{ fontSize: 12, color: '#64748b' }}>
                  {adminText(locale, 'socialDestinationsLabel')}:{' '}
                  {post.destinations.join(' / ') || '—'}
                </span>
              </div>
              <p
                style={{
                  fontSize: 14,
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                  margin: '8px 0 0',
                }}
              >
                {post.text}
              </p>
              {post.photoUrls.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginTop: 8,
                  }}
                >
                  {post.photoUrls.map((url) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={url}
                      src={url}
                      alt=""
                      style={{
                        width: 72,
                        height: 72,
                        objectFit: 'cover',
                        borderRadius: 8,
                      }}
                    />
                  ))}
                </div>
              )}
              {post.status === 'posted' && (
                <p style={{ fontSize: 12.5, color: '#475569', margin: '8px 0 0' }}>
                  {adminText(locale, 'socialPostedAtLabel')}: {post.postedAt ?? ''}
                  {post.postedUrl && (
                    <>
                      {'　'}
                      {adminText(locale, 'socialPostedUrlLabel')}:{' '}
                      <a href={post.postedUrl} target="_blank" rel="noreferrer">
                        {post.postedUrl}
                      </a>
                    </>
                  )}
                </p>
              )}
              {post.status === 'queued' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={actingPostId === post.id}
                    onClick={() => void handleSkip(post)}
                  >
                    {adminText(locale, 'socialSkipButton')}
                  </button>
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={actingPostId === post.id}
                    onClick={() => void handleDelete(post)}
                  >
                    {adminText(locale, 'socialDeleteButton')}
                  </button>
                </div>
              )}
            </article>
          ))
        )}
        {error && <p style={adminErrorTextStyle}>{error}</p>}
        {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}

        <h2 style={sectionTitleStyle}>
          {adminText(locale, 'socialFiltersTitle')}
        </h2>
        <section style={{ ...siteCardStyle, padding: '14px 18px', marginTop: 8 }}>
          {snsFilters.length === 0 ? (
            <p style={{ fontSize: 13.5, color: '#64748b', margin: 0 }}>—</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.8 }}>
              {snsFilters.map((filter) => (
                <li key={filter}>{filter}</li>
              ))}
            </ul>
          )}
          <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 8 }}>
            {adminText(locale, 'socialFiltersNote')}
          </p>
        </section>

        <h2 style={sectionTitleStyle}>{adminText(locale, 'socialKeysTitle')}</h2>
        <section style={{ ...siteCardStyle, padding: '14px 18px', marginTop: 8 }}>
          {hasAiConnection && (
            <p
              style={{
                fontSize: 13.5,
                color: '#166534',
                backgroundColor: '#dcfce7',
                borderRadius: 12,
                padding: '10px 14px',
                lineHeight: 1.7,
                marginTop: 0,
              }}
            >
              {adminText(locale, 'socialAiConnectedNote')}
            </p>
          )}
          <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7, marginTop: 0 }}>
            {adminText(locale, 'socialKeysFallbackNote')}
          </p>
          <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7 }}>
            {adminText(locale, 'socialKeysNote')}
          </p>
          <button
            type="button"
            style={sitePrimaryButtonStyle}
            disabled={busy}
            onClick={() => void handleIssueKey()}
          >
            {adminText(locale, 'socialIssueKeyButton')}
          </button>
          {issuedToken && connectionUrl && (
            <div
              style={{
                marginTop: 14,
                padding: '12px 14px',
                borderRadius: 12,
                backgroundColor: '#fffbeb',
                border: '1px solid #fde68a',
              }}
            >
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>
                {adminText(locale, 'socialConnectUrlLabel')}
              </span>
              <p
                style={{
                  fontSize: 13,
                  lineHeight: 1.6,
                  wordBreak: 'break-all',
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '10px 12px',
                  marginTop: 6,
                  marginBottom: 0,
                }}
              >
                {connectionUrl}
              </p>
              <button
                type="button"
                style={{ ...sitePrimaryButtonStyle, marginTop: 10, width: '100%' }}
                onClick={() => void handleCopyUrl()}
              >
                {adminText(locale, 'socialCopyButton')}
              </button>
              <p style={{ fontSize: 12.5, color: '#92400e', marginTop: 10, lineHeight: 1.7 }}>
                {adminText(locale, 'socialConnectUrlNote')}
              </p>
            </div>
          )}
          {copied && (
            <p style={{ fontSize: 13.5, color: '#334155', marginTop: 10 }}>
              {adminText(locale, 'socialCopied')}
            </p>
          )}
          {keys.length === 0 ? (
            <p style={{ fontSize: 13.5, color: '#64748b', marginTop: 12 }}>
              {adminText(locale, 'socialKeysEmpty')}
            </p>
          ) : (
            keys.map((key) => (
              <div
                key={key.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  marginTop: 10,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 13 }}>{key.createdAt}</span>
                {key.revokedAt ? (
                  <span style={statusBadgeStyle('skipped')}>
                    {adminText(locale, 'socialKeyRevokedBadge')}
                  </span>
                ) : (
                  <>
                    <span style={statusBadgeStyle('posted')}>
                      {adminText(locale, 'socialKeyActiveBadge')}
                    </span>
                    <button
                      type="button"
                      style={smallButtonStyle}
                      disabled={busy}
                      onClick={() => void handleRevokeKey(key)}
                    >
                      {adminText(locale, 'socialRevokeButton')}
                    </button>
                  </>
                )}
              </div>
            ))
          )}
        </section>

    </AdminShell>
  );
}
