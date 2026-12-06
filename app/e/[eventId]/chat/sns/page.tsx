'use client';

// app/e/[eventId]/chat/sns/page.tsx
// トーク一覧（ハブ）から入る SNS 投稿の作成画面。
// 投稿は主催者が作る投稿と同じキューに入り、確認ルール・投稿先
// （Threads は常時、Instagram は写真付きのみ）も同じ。
// 参拝者は端末認証、出店者は出店者セッションで投稿できる。
// 出店者の場合は名前入力を出さず、店舗名で投稿される。
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { resolvePostingBackHref } from '@/lib/chat-hub';
import { adContainerStyle } from '@/components/AdsPublic';

const MAX_PHOTOS = 4;

const containerStyle: React.CSSProperties = {
  ...adContainerStyle,
  backgroundColor: '#f8fafc',
};

export default function SnsComposerPage() {
  const params = useParams<{ eventId: string }>();
  const searchParams = useSearchParams();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [isExhibitor, setIsExhibitor] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [posted, setPosted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
      const storedName = window.localStorage.getItem(`event-chat-name:${eventId}`);
      if (storedName) setName(storedName);
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  // 端末認証の用意（共通ヘルパー。既存セッションは上書きしない）
  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  // 出店者セッションなら名前入力を出さない
  useEffect(() => {
    if (!user) return;
    void (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/events/${eventId}/exhibitor-me`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        setIsExhibitor(res.ok);
      } catch {
        setIsExhibitor(false);
      }
    })();
  }, [user, eventId]);

  const handlePhoto = async (file: File | null | undefined) => {
    if (!file || !user || uploading || photoUrls.length >= MAX_PHOTOS) return;
    setUploading(true);
    setMessage('');
    try {
      const idToken = await user.getIdToken();
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(
        `/api/events/${eventId}/chat/social-posts/photo`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
          body: form,
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== 'string') {
        throw new Error('upload failed');
      }
      setPhotoUrls((prev) => [...prev, data.url as string]);
    } catch {
      setMessage(uiText(locale, 'chatPhotoFailed'));
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!user || submitting || (!text.trim() && photoUrls.length === 0)) {
      return;
    }
    setSubmitting(true);
    setMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/social-posts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          text: text.trim(),
          name: isExhibitor ? '' : name,
          photoUrls,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return;
      }
      try {
        window.localStorage.setItem(`event-chat-name:${eventId}`, name);
      } catch {
        // 保存できなくても続行する
      }
      setPosted(true);
      setText('');
      setPhotoUrls([]);
    } catch {
      setMessage(uiText(locale, 'chatSendFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  // 戻り先は入ってきた側のハブ（入口不明なら参拝者ハブ）
  const backHref = resolvePostingBackHref(eventId, searchParams.get('from'));

  return (
    <main style={containerStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
        <h1 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
          <span aria-hidden style={{ marginRight: 6 }}>
            📣
          </span>
          {uiText(locale, 'hubSnsRow')}
        </h1>
      </div>

      <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
        {uiText(locale, 'snsComposerNote')}
      </p>

      {!isExhibitor && (
        <label
          style={{
            display: 'block',
            fontSize: 12.5,
            color: '#64748b',
            marginTop: 14,
          }}
        >
          {uiText(locale, 'chatNamePlaceholder')}
          <input
            type="text"
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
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
      )}

      <textarea
        value={text}
        maxLength={1000}
        onChange={(e) => setText(e.target.value)}
        placeholder={uiText(locale, 'snsTextPlaceholder')}
        rows={5}
        style={{
          display: 'block',
          width: '100%',
          marginTop: 14,
          padding: '10px 12px',
          fontSize: 14.5,
          borderRadius: 12,
          border: '1px solid #cbd5e1',
          boxSizing: 'border-box',
          resize: 'vertical',
        }}
      />

      {photoUrls.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {photoUrls.map((url) => (
            <span key={url} style={{ position: 'relative' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt=""
                style={{
                  width: 64,
                  height: 64,
                  objectFit: 'cover',
                  borderRadius: 10,
                  display: 'block',
                }}
              />
              <button
                type="button"
                aria-label={uiText(locale, 'chatRemovePhoto')}
                onClick={() =>
                  setPhotoUrls((prev) => prev.filter((u) => u !== url))
                }
                style={{
                  position: 'absolute',
                  top: -6,
                  right: -6,
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  border: 'none',
                  backgroundColor: '#0f172a',
                  color: '#fff',
                  fontSize: 12,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(15, 23, 42, 0.25)',
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          disabled={uploading || photoUrls.length >= MAX_PHOTOS}
          onClick={() => fileRef.current?.click()}
          style={{
            padding: '10px 14px',
            fontSize: 13.5,
            fontWeight: 700,
            borderRadius: 999,
            border: '1px solid #cbd5e1',
            backgroundColor: '#ffffff',
            color: '#334155',
            cursor: 'pointer',
            opacity: uploading || photoUrls.length >= MAX_PHOTOS ? 0.5 : 1,
            boxShadow: '0 3px 10px rgba(15, 23, 42, 0.10)',
          }}
        >
          🖼️ {uiText(locale, 'snsPhotoAdd')}
        </button>
        <button
          type="button"
          disabled={
            submitting || (!text.trim() && photoUrls.length === 0)
          }
          onClick={() => void submit()}
          style={{
            flex: 1,
            padding: '10px 14px',
            fontSize: 14.5,
            fontWeight: 800,
            borderRadius: 999,
            border: 'none',
            backgroundColor: '#19b8a6',
            color: '#ffffff',
            cursor: 'pointer',
            opacity:
              submitting || (!text.trim() && photoUrls.length === 0)
                ? 0.5
                : 1,
            boxShadow: '0 4px 14px rgba(25, 184, 166, 0.35)',
          }}
        >
          {uiText(locale, 'snsSubmitButton')}
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handlePhoto(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {message && (
        <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 10 }}>
          {message}
        </p>
      )}
      {posted && (
        <p style={{ fontSize: 13.5, color: '#0f766e', marginTop: 10 }}>
          {uiText(locale, 'snsPostedNote')}
        </p>
      )}
    </main>
  );
}
