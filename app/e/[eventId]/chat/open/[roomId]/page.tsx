'use client';

// app/e/[eventId]/chat/open/[roomId]/page.tsx
// オープンチャット（公開ルーム）。サイト全体ルーム（roomId = 'site'）と
// 出店者ルーム（roomId = 出店者ID）。誰でも読める。投稿には端末認証と
// イベント登録が必要。表示名は任意入力で端末にだけ保存する。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { useExternalReturnBack } from '@/lib/external-return';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adContainerStyle } from '@/components/AdsPublic';

interface OpenMessageView {
  id: string;
  senderName: string;
  text: string;
  createdAt: string;
  mine: boolean;
}

export default function OpenChatRoomPage() {
  const params = useParams<{ eventId: string; roomId: string }>();
  const eventId = params.eventId;
  const roomId = params.roomId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<OpenMessageView[]>([]);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const storedLocale = window.localStorage.getItem(
        `event-locale:${eventId}`,
      );
      if (storedLocale) setLocale(normalizeLocale(storedLocale));
      const storedName = window.localStorage.getItem(`chat-name:${eventId}`);
      if (storedName) setName(storedName);
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  // 端末認証の用意は共通ヘルパーに任せる。保存済みセッションの復元を
  // 待ち、既存セッション（出店者・主催者）があれば絶対に上書きしない
  // （復元前の user=null を見て匿名サインインすると、出店者セッションを
  // 別タブごと壊してしまうため、この画面からは直接呼ばない）。
  useEffect(() => {
    void ensureVisitorUser(auth);
  }, []);

  // 特設サイトから直接入ってきた場合は、戻るリンクをサイトへ戻す
  const back = useExternalReturnBack(`/e/${eventId}/chat`);

  const load = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (user) {
        headers.Authorization = `Bearer ${await user.getIdToken()}`;
      }
      const res = await fetch(
        `/api/events/${eventId}/chat/open/${roomId}`,
        { headers },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAvailable(false);
        return;
      }
      setAvailable(true);
      setMessages(data.messages as OpenMessageView[]);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId, roomId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const send = async () => {
    const text = draft.trim();
    if (!user || !text || sending) return;
    setSending(true);
    setActionMessage('');
    try {
      try {
        window.localStorage.setItem(`chat-name:${eventId}`, name);
      } catch {
        // 保存できなくても続行する
      }
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/open/${roomId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ text, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return;
      }
      setDraft('');
      await load();
    } catch {
      setActionMessage(uiText(locale, 'chatSendFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <main style={adContainerStyle}>
      <p style={{ margin: '0 0 8px' }}>
        <a
          href={back.href}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, back.external ? 'chatBackToEvent' : 'chatTitle')}
        </a>
      </p>
      <h1 style={{ fontSize: 19, fontWeight: 800, margin: '0 0 12px' }}>
        💬{' '}
        {roomId === 'site'
          ? uiText(locale, 'chatOpenSiteTitle')
          : uiText(locale, 'chatOpenShopTitle')}
      </h1>

      {loadFailed && (
        <p style={{ fontSize: 14, color: '#b91c1c' }}>
          {uiText(locale, 'chatLoadFailed')}
        </p>
      )}
      {available === false && (
        <p style={{ fontSize: 14, color: '#64748b' }}>
          {uiText(locale, 'chatUnavailable')}
        </p>
      )}

      {available && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {messages.length === 0 && (
              <p style={{ fontSize: 14, color: '#64748b' }}>
                {uiText(locale, 'chatOpenEmpty')}
              </p>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                style={{
                  alignSelf: message.mine ? 'flex-end' : 'flex-start',
                  maxWidth: '82%',
                }}
              >
                {!message.mine && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: '#64748b',
                      marginBottom: 2,
                    }}
                  >
                    {message.senderName ||
                      uiText(locale, 'chatAnonymous')}
                  </div>
                )}
                <div
                  style={{
                    backgroundColor: message.mine ? '#19b8a6' : '#ffffff',
                    color: message.mine ? '#ffffff' : '#0f172a',
                    borderRadius: 14,
                    padding: '8px 12px',
                    fontSize: 14.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    boxShadow: '0 1px 2px rgba(15,23,42,0.08)',
                  }}
                >
                  {message.text}
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          <input
            type="text"
            value={name}
            maxLength={20}
            onChange={(e) => setName(e.target.value)}
            placeholder={uiText(locale, 'chatNamePlaceholder')}
            style={{
              width: '100%',
              marginTop: 16,
              padding: '9px 12px',
              fontSize: 14,
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              boxSizing: 'border-box',
            }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input
              type="text"
              value={draft}
              maxLength={1000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void send();
              }}
              placeholder={uiText(locale, 'chatMessagePlaceholder')}
              style={{
                flex: 1,
                padding: '10px 12px',
                fontSize: 14.5,
                borderRadius: 999,
                border: '1px solid #cbd5e1',
                boxSizing: 'border-box',
              }}
            />
            <button
              type="button"
              disabled={sending || !draft.trim()}
              onClick={() => void send()}
              style={{
                padding: '10px 18px',
                fontSize: 14.5,
                fontWeight: 800,
                borderRadius: 999,
                border: 'none',
                backgroundColor: '#19b8a6',
                color: '#ffffff',
                cursor: 'pointer',
              }}
            >
              {uiText(locale, 'chatSend')}
            </button>
          </div>
          {actionMessage && (
            <p style={{ fontSize: 13.5, color: '#b91c1c', marginTop: 10 }}>
              {actionMessage}
            </p>
          )}
        </>
      )}
    </main>
  );
}
