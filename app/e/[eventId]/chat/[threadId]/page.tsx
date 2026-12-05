'use client';

// app/e/[eventId]/chat/[threadId]/page.tsx
// 参拝者の問い合わせチャット（1対1の会話画面）。LINE風の吹き出しで
// 自分は右、相手は左。AI の返信は「AI」と分かる表示にする。
// 更新は数秒おきの再取得（ポーリング）で行う。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { useExternalReturnBack } from '@/lib/external-return';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adContainerStyle } from '@/components/AdsPublic';

interface ChatMessageView {
  id: string;
  sender: string;
  senderName: string;
  text: string;
  createdAt: string;
}

interface ThreadView {
  id: string;
  pairType: string;
  exhibitorName: string | null;
  status: string;
}

export default function ChatThreadPage() {
  const params = useParams<{ eventId: string; threadId: string }>();
  const eventId = params.eventId;
  const threadId = params.threadId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [thread, setThread] = useState<ThreadView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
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
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(
        `/api/events/${eventId}/chat/threads/${threadId}`,
        { headers: { Authorization: `Bearer ${idToken}` } },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setThread(data.thread as ThreadView);
      setMessages(data.messages as ChatMessageView[]);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId, threadId]);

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
      const idToken = await user.getIdToken();
      const res = await fetch(
        `/api/events/${eventId}/chat/threads/${threadId}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ text }),
        },
      );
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

  const closed = thread?.status === 'closed';
  const title =
    thread?.pairType === 'member-exhibitor'
      ? (thread.exhibitorName ?? '')
      : uiText(locale, 'chatSenderOrganizer');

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
        {title}
      </h1>

      {loadFailed && (
        <p style={{ fontSize: 14, color: '#b91c1c' }}>
          {uiText(locale, 'chatLoadFailed')}
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {messages.map((message) => {
          const mine = message.sender === 'member';
          const senderLabel =
            message.sender === 'ai'
              ? `🤖 ${uiText(locale, 'chatSenderAi')}`
              : message.sender === 'organizer'
                ? uiText(locale, 'chatSenderOrganizer')
                : message.senderName || '';
          return (
            <div
              key={message.id}
              style={{
                alignSelf: mine ? 'flex-end' : 'flex-start',
                maxWidth: '82%',
              }}
            >
              {!mine && senderLabel && (
                <div
                  style={{ fontSize: 11.5, color: '#64748b', marginBottom: 2 }}
                >
                  {senderLabel}
                </div>
              )}
              <div
                style={{
                  backgroundColor: mine ? '#19b8a6' : '#ffffff',
                  color: mine ? '#ffffff' : '#0f172a',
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
          );
        })}
        <div ref={bottomRef} />
      </div>

      {closed ? (
        <p style={{ fontSize: 13.5, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'chatClosedNote')}
        </p>
      ) : (
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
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
      )}
      {actionMessage && (
        <p style={{ fontSize: 13.5, color: '#b91c1c', marginTop: 10 }}>
          {actionMessage}
        </p>
      )}
    </main>
  );
}
