'use client';

// app/e/[eventId]/theme/page.tsx
// お題ルーム。お題への投稿の一覧（公開ページ）と投稿フォーム。
// 来場者トップのお題セクションは最新の数件だけなので、ここで
// 全件（新しい順）を見せる。閲覧は認証なしでできる。
// 投稿には端末認証とイベント登録が必要（出店者セッションでも
// 投稿でき、その場合は店舗名で投稿される）。
// お題がオフのときはその旨を表示する。
// 投稿の内容は原文のまま、画面の固定文だけ4言語辞書で出す。
// 上部ヘッダーの「←」は、入ってきた側のハブへ戻す
// （出店者ハブから ?from=exhibitor で入った場合は出店者ハブへ）。
// 位置と形は SNS投稿画面のヘッダー（矢印＋タイトルの行）に揃える。
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { resolvePostingBackHref } from '@/lib/chat-hub';
import { adContainerStyle } from '@/components/AdsPublic';

interface ThemePostItem {
  id: string;
  name: string;
  text: string;
  createdAt: string;
}

export default function ThemePostsPage() {
  const params = useParams<{ eventId: string }>();
  const searchParams = useSearchParams();
  const eventId = params.eventId;
  // 戻り先は入ってきた側のハブ（入口不明なら参拝者ハブ）
  const backHref = resolvePostingBackHref(eventId, searchParams.get('from'));
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [themeTitle, setThemeTitle] = useState('');
  const [themeEnabled, setThemeEnabled] = useState<boolean | null>(null);
  const [posts, setPosts] = useState<ThemePostItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [postName, setPostName] = useState('');
  const [postText, setPostText] = useState('');
  const [posting, setPosting] = useState(false);
  const [postMessage, setPostMessage] = useState('');

  useEffect(() => {
    try {
      const storedName = window.localStorage.getItem(
        `event-chat-name:${eventId}`,
      );
      if (storedName) setPostName(storedName);
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  // 端末認証の用意（共通ヘルパー。既存セッションは上書きしない）
  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  const submitPost = async () => {
    if (!user || posting || !postText.trim()) return;
    setPosting(true);
    setPostMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/site/theme`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ name: postName, text: postText.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPostMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return;
      }
      try {
        window.localStorage.setItem(`event-chat-name:${eventId}`, postName);
      } catch {
        // 保存できなくても続行する
      }
      setPostText('');
      if (data.post) {
        setPosts((prev) => [data.post as ThemePostItem, ...(prev ?? [])]);
      }
    } catch {
      setPostMessage(uiText(locale, 'chatSendFailed'));
    } finally {
      setPosting(false);
    }
  };

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(`event-locale:${eventId}`);
    } catch {
      // 保存が読めなくても続行する
    }
    if (stored) setLocale(normalizeLocale(stored));
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.event) {
          setEventName(String(data.event.name ?? ''));
          if (!stored) setLocale(normalizeLocale(data.event.defaultLocale));
        }
      } catch {
        // イベント名が無くても一覧は出す
      }
      try {
        // 本人が分かればブロック相手の投稿を隠すため、トークンを付ける
        const headers = user
          ? { Authorization: `Bearer ${await user.getIdToken()}` }
          : undefined;
        const res = await fetch(
          `/api/events/${eventId}/site/theme?limit=500`,
          { headers },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setLoadFailed(true);
          setPosts([]);
          return;
        }
        setThemeEnabled(data.theme?.enabled === true);
        setThemeTitle(String(data.theme?.title ?? ''));
        setPosts((data.posts as ThemePostItem[]) ?? []);
      } catch {
        setLoadFailed(true);
        setPosts([]);
      }
    })();
  }, [eventId, user]);

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginTop: 6,
        }}
      >
        <a
          href={backHref}
          style={{
            fontSize: 18,
            fontWeight: 700,
            color: '#0f172a',
            textDecoration: 'none',
            padding: '2px 4px 2px 0',
          }}
        >
          ←
        </a>
        <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
          {uiText(locale, 'themeListTitle')}
        </h1>
      </div>
      {themeTitle && (
        <p style={{ fontSize: 15, fontWeight: 700, margin: '8px 0 0' }}>
          {themeTitle}
        </p>
      )}

      {posts === null && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {loadFailed && (
        <p style={{ fontSize: 14, color: '#b91c1c', marginTop: 16 }}>
          {uiText(locale, 'themeListLoadFailed')}
        </p>
      )}
      {posts !== null && themeEnabled === false && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'themeDisabledNote')}
        </p>
      )}
      {posts !== null && themeEnabled === true && posts.length === 0 && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'themePostsEmpty')}
        </p>
      )}
      {themeEnabled === true && (
        <div
          style={{
            backgroundColor: '#ffffff',
            borderRadius: 16,
            padding: '12px 14px',
            marginTop: 14,
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
          }}
        >
          <label
            style={{ display: 'block', fontSize: 12.5, color: '#64748b' }}
          >
            {uiText(locale, 'themePostNamePlaceholder')}
            <input
              type="text"
              value={postName}
              maxLength={20}
              onChange={(e) => setPostName(e.target.value)}
              style={{
                display: 'block',
                width: '100%',
                marginTop: 4,
                padding: '8px 10px',
                fontSize: 14,
                borderRadius: 12,
                border: '1px solid #cbd5e1',
                boxSizing: 'border-box',
              }}
            />
          </label>
          <textarea
            value={postText}
            maxLength={1000}
            onChange={(e) => setPostText(e.target.value)}
            placeholder={uiText(locale, 'themePostPlaceholder')}
            rows={3}
            style={{
              display: 'block',
              width: '100%',
              marginTop: 10,
              padding: '9px 10px',
              fontSize: 14.5,
              borderRadius: 12,
              border: '1px solid #cbd5e1',
              boxSizing: 'border-box',
              resize: 'vertical',
            }}
          />
          <button
            type="button"
            disabled={posting || !postText.trim()}
            onClick={() => void submitPost()}
            style={{
              marginTop: 10,
              width: '100%',
              padding: '10px 14px',
              fontSize: 14.5,
              fontWeight: 800,
              borderRadius: 999,
              border: 'none',
              backgroundColor: '#19b8a6',
              color: '#ffffff',
              cursor: 'pointer',
              opacity: posting || !postText.trim() ? 0.5 : 1,
              boxShadow: '0 4px 14px rgba(25, 184, 166, 0.35)',
            }}
          >
            {uiText(locale, 'themePostButton')}
          </button>
          {postMessage && (
            <p style={{ fontSize: 13, color: '#b91c1c', margin: '8px 0 0' }}>
              {postMessage}
            </p>
          )}
        </div>
      )}

      {themeEnabled === true &&
        posts?.map((post) => (
          <div
            key={post.id}
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 16,
              padding: '12px 14px',
              marginTop: 10,
              boxShadow: '0 2px 10px rgba(15, 23, 42, 0.07)',
            }}
          >
            <p style={{ fontSize: 14, margin: 0, whiteSpace: 'pre-wrap' }}>
              {post.text}
            </p>
            <p style={{ fontSize: 11, color: '#8a7f6d', margin: '4px 0 0' }}>
              {post.name || uiText(locale, 'themeAnonymous')}
            </p>
          </div>
        ))}
    </main>
  );
}
