'use client';

// app/e/[eventId]/chat/page.tsx
// 参拝者のチャット画面（入口）。自分の問い合わせスレッド一覧と
// 未読数、新規問い合わせの開始（主催者／出店者）、オープンチャット
// （サイト全体／出店者ごと）への入口を出す。
// 身元は端末認証のみ。表示名は任意入力（端末にだけ保存する）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { useExternalReturnBack } from '@/lib/external-return';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { adContainerStyle } from '@/components/AdsPublic';

interface ChatShop {
  exhibitorId: string;
  name: string;
  inquiryAvailable: boolean;
  openAvailable: boolean;
}

interface ChatThreadView {
  id: string;
  pairType: string;
  exhibitorId: string | null;
  exhibitorName: string | null;
  status: string;
  lastMessageText: string;
  lastSender: string;
  lastMessageAt: string;
  unread: number;
}

interface ChatSummary {
  visible: boolean;
  registered: boolean;
  chat: {
    inquiryEnabled: boolean;
    openEnabled: boolean;
    shopOpenEnabled: boolean;
  };
  threads: ChatThreadView[];
  totalUnread: number;
  shops: ChatShop[];
  siteRoom: { roomId: string; available: boolean };
}

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: 12,
  padding: '12px 14px',
  marginTop: 10,
  display: 'block',
  textDecoration: 'none',
  color: '#0f172a',
};

export default function ChatHomePage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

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

  // 特設サイトから入ってきた場合は、戻るリンクをサイトへ戻す
  const back = useExternalReturnBack(`/e/${eventId}`);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setSummary(data as ChatSummary);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 20000);
    return () => clearInterval(timer);
  }, [load]);

  const startThread = async (input: {
    pairType: 'member-organizer' | 'member-exhibitor';
    exhibitorId?: string;
  }) => {
    if (!user || busy) return;
    setBusy(true);
    setActionMessage('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/threads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          pairType: input.pairType,
          exhibitorId: input.exhibitorId,
          name: nameRef.current?.value ?? '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.thread?.id) {
        setActionMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return;
      }
      window.location.href = `/e/${eventId}/chat/${data.thread.id}`;
    } catch {
      setActionMessage(uiText(locale, 'chatSendFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main style={adContainerStyle}>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
        💬 {uiText(locale, 'chatTitle')}
      </h1>

      {summary === null && !loadFailed && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'loading')}
        </p>
      )}
      {loadFailed && (
        <p style={{ fontSize: 14, color: '#b91c1c', marginTop: 16 }}>
          {uiText(locale, 'chatLoadFailed')}
        </p>
      )}
      {summary !== null && !summary.visible && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 16 }}>
          {uiText(locale, 'chatUnavailable')}
        </p>
      )}

      {summary?.visible && (
        <>
          <label
            style={{
              display: 'block',
              fontSize: 12.5,
              color: '#64748b',
              marginTop: 16,
            }}
          >
            {uiText(locale, 'chatNamePlaceholder')}
            <input
              ref={nameRef}
              type="text"
              maxLength={20}
              style={{
                display: 'block',
                width: '100%',
                marginTop: 6,
                padding: '9px 10px',
                fontSize: 14,
                borderRadius: 10,
                border: '1px solid #cbd5e1',
                boxSizing: 'border-box',
              }}
            />
          </label>

          <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 22 }}>
            {uiText(locale, 'chatMyThreads')}
            {summary.totalUnread > 0 && (
              <span
                style={{
                  marginLeft: 8,
                  backgroundColor: '#dc2626',
                  color: '#fff',
                  fontSize: 12,
                  fontWeight: 800,
                  borderRadius: 999,
                  padding: '2px 8px',
                }}
              >
                {summary.totalUnread}
              </span>
            )}
          </h2>

          {summary.chat.inquiryEnabled && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void startThread({ pairType: 'member-organizer' })}
              style={{
                ...cardStyle,
                width: '100%',
                textAlign: 'left',
                border: '1px solid #e2e8f0',
                fontSize: 15,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              ✉️ {uiText(locale, 'chatInquiryToOrganizer')}
            </button>
          )}

          {summary.threads.length === 0 && (
            <p style={{ fontSize: 14, color: '#64748b', marginTop: 10 }}>
              {uiText(locale, 'chatNoThreads')}
            </p>
          )}
          {summary.threads.map((thread) => (
            <a
              key={thread.id}
              href={`/e/${eventId}/chat/${thread.id}`}
              style={cardStyle}
            >
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                {thread.pairType === 'member-exhibitor'
                  ? (thread.exhibitorName ?? '')
                  : uiText(locale, 'chatSenderOrganizer')}
                {thread.unread > 0 && (
                  <span
                    style={{
                      marginLeft: 8,
                      backgroundColor: '#dc2626',
                      color: '#fff',
                      fontSize: 11.5,
                      fontWeight: 800,
                      borderRadius: 999,
                      padding: '1px 7px',
                    }}
                  >
                    {thread.unread}
                  </span>
                )}
              </span>
              {thread.lastMessageText && (
                <span
                  style={{
                    display: 'block',
                    fontSize: 13,
                    color: '#64748b',
                    marginTop: 4,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {thread.lastMessageText}
                </span>
              )}
            </a>
          ))}

          {summary.shops.some((shop) => shop.inquiryAvailable) && (
            <>
              <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 22 }}>
                {uiText(locale, 'chatInquiryToShop')}
              </h2>
              {summary.shops
                .filter((shop) => shop.inquiryAvailable)
                .map((shop) => (
                  <button
                    key={shop.exhibitorId}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void startThread({
                        pairType: 'member-exhibitor',
                        exhibitorId: shop.exhibitorId,
                      })
                    }
                    style={{
                      ...cardStyle,
                      width: '100%',
                      textAlign: 'left',
                      border: '1px solid #e2e8f0',
                      fontSize: 15,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    🏮 {shop.name}
                  </button>
                ))}
            </>
          )}

          {(summary.siteRoom.available ||
            summary.shops.some((shop) => shop.openAvailable)) && (
            <>
              <h2 style={{ fontSize: 16, fontWeight: 800, marginTop: 22 }}>
                {uiText(locale, 'chatOpenSiteTitle')}
              </h2>
              {summary.siteRoom.available && (
                <a
                  href={`/e/${eventId}/chat/open/${summary.siteRoom.roomId}`}
                  style={cardStyle}
                >
                  <span style={{ fontSize: 15, fontWeight: 700 }}>
                    💬 {uiText(locale, 'chatOpenSiteTitle')}
                  </span>
                </a>
              )}
              {summary.shops
                .filter((shop) => shop.openAvailable)
                .map((shop) => (
                  <a
                    key={shop.exhibitorId}
                    href={`/e/${eventId}/chat/open/${shop.exhibitorId}`}
                    style={cardStyle}
                  >
                    <span style={{ fontSize: 15, fontWeight: 700 }}>
                      🏮 {shop.name}｜{uiText(locale, 'chatOpenShopTitle')}
                    </span>
                  </a>
                ))}
            </>
          )}

          {actionMessage && (
            <p style={{ fontSize: 13.5, color: '#b91c1c', marginTop: 12 }}>
              {actionMessage}
            </p>
          )}
        </>
      )}

      <p style={{ marginTop: 24 }}>
        <a
          href={back.href}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ← {uiText(locale, 'chatBackToEvent')}
        </a>
      </p>
    </main>
  );
}
