'use client';

// app/e/[eventId]/theme/page.tsx
// お題への投稿の一覧（公開ページ）。来場者トップのお題セクションは
// 最新の数件だけなので、ここで全件（新しい順）を見せる。
// 認証なしで閲覧できる。お題がオフのときはその旨を表示する。
// 投稿の内容は参拝者の原文のまま、画面の固定文だけ4言語辞書で出す。
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adContainerStyle } from '@/components/AdsPublic';

interface ThemePostItem {
  id: string;
  name: string;
  text: string;
  createdAt: string;
}

export default function ThemePostsPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [eventName, setEventName] = useState('');
  const [themeTitle, setThemeTitle] = useState('');
  const [themeEnabled, setThemeEnabled] = useState<boolean | null>(null);
  const [posts, setPosts] = useState<ThemePostItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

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
        const res = await fetch(
          `/api/events/${eventId}/site/theme?limit=500`,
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
  }, [eventId]);

  return (
    <main style={adContainerStyle}>
      <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', margin: 0 }}>
        {eventName}
      </p>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '6px 0 0' }}>
        {uiText(locale, 'themeListTitle')}
      </h1>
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
      {themeEnabled === true &&
        posts?.map((post) => (
          <div
            key={post.id}
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 12,
              padding: '12px 14px',
              marginTop: 10,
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

      <p style={{ marginTop: 24 }}>
        <a
          href={`/e/${eventId}`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'themeListBack')}
        </a>
      </p>
    </main>
  );
}
