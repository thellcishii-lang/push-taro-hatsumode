'use client';

// app/e/[eventId]/exhibitor/chat/page.tsx
// 出店者のチャット専用画面（LINE風）。お客さまからの問い合わせと
// 主催者との専用チャットを1つの受信箱で扱う。自店のオープンチャット
// の非表示管理と、有料モードでの有効化もここで行う。
// ログインは消込画面と同じセッション（exhibitor-login の
// カスタムトークン）をそのまま使う。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { redeemText } from '@/lib/ui-text';
import { adContainerStyle } from '@/components/AdsPublic';

interface ThreadItem {
  id: string;
  pairType: string;
  memberName: string;
  status: string;
  lastMessageText: string;
  lastSender: string;
  lastMessageAt: string;
  unread: number;
}

interface MessageItem {
  id: string;
  sender: string;
  senderName: string;
  text: string;
  createdAt: string;
}

interface OpenMessageItem {
  id: string;
  senderName: string;
  text: string;
  hidden: boolean;
  createdAt: string;
}

interface Summary {
  chat: {
    shopMode: string;
    shopChatPrice: number | null;
    organizerShopEnabled: boolean;
  };
  exhibitor: { id: string; name: string; chatActive: boolean };
  inquiryAvailable: boolean;
  threads: ThreadItem[];
  totalUnread: number;
  roomAvailable: boolean;
}

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

export default function ExhibitorChatPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [roomMessages, setRoomMessages] = useState<OpenMessageItem[]>([]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(`event-locale:${eventId}`);
      if (stored) setLocale(normalizeLocale(stored));
    } catch {
      // 読めなくても続行する
    }
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, [eventId]);

  const callApi = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error('login required');
      const idToken = await user.getIdToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          ...(init?.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : redeemText(locale, 'chatLoadFailed'),
        );
      }
      return data as Record<string, unknown>;
    },
    [user, locale],
  );

  const loadSummary = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/exhibitor`);
      setSummary(data as unknown as Summary);
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId, callApi]);

  const loadMessages = useCallback(async () => {
    if (!user || !selectedId) return;
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/exhibitor/threads/${selectedId}`,
      );
      setMessages((data.messages as MessageItem[]) ?? []);
    } catch {
      // 会話の失敗は静かに
    }
  }, [user, eventId, selectedId, callApi]);

  const loadRoom = useCallback(async () => {
    if (!user || !summary?.roomAvailable) return;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/exhibitor/room`);
      setRoomMessages((data.messages as OpenMessageItem[]) ?? []);
    } catch {
      // ルームの失敗は静かに
    }
  }, [user, eventId, summary?.roomAvailable, callApi]);

  useEffect(() => {
    void loadSummary();
    if (!user) return;
    const timer = setInterval(() => void loadSummary(), 15000);
    return () => clearInterval(timer);
  }, [loadSummary, user]);

  useEffect(() => {
    void loadMessages();
    if (!selectedId) return;
    const timer = setInterval(() => void loadMessages(), 5000);
    return () => clearInterval(timer);
  }, [loadMessages, selectedId]);

  useEffect(() => {
    void loadRoom();
  }, [loadRoom]);

  const selectedThread =
    summary?.threads.find((t) => t.id === selectedId) ?? null;

  const sendReply = async () => {
    const text = draft.trim();
    if (!selectedId || !text || busy) return;
    setBusy(true);
    setActionMessage('');
    try {
      await callApi(
        `/api/events/${eventId}/chat/exhibitor/threads/${selectedId}`,
        {
          method: 'POST',
          body: JSON.stringify({ text }),
        },
      );
      setDraft('');
      await Promise.all([loadMessages(), loadSummary()]);
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chatSendFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const startOrganizerThread = async () => {
    if (busy) return;
    setBusy(true);
    setActionMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/exhibitor`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadSummary();
      const thread = data.thread as { id?: string } | undefined;
      if (thread?.id) setSelectedId(thread.id);
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chatSendFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/chat/exhibitor`, {
        method: 'PATCH',
        body: JSON.stringify({ chatActive: next }),
      });
      await loadSummary();
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chatSendFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const setRoomHidden = async (message: OpenMessageItem, hidden: boolean) => {
    setActionMessage('');
    try {
      await callApi(`/api/events/${eventId}/chat/exhibitor/room`, {
        method: 'POST',
        body: JSON.stringify({ messageId: message.id, hidden }),
      });
      await loadRoom();
    } catch (e) {
      setActionMessage(
        e instanceof Error ? e.message : redeemText(locale, 'chatSendFailed'),
      );
    }
  };

  const threadTitle = (thread: ThreadItem): string =>
    thread.pairType === 'exhibitor-organizer'
      ? redeemText(locale, 'chatFromOrganizer')
      : thread.memberName || redeemText(locale, 'chatFromCustomer');

  return (
    <main style={adContainerStyle}>
      <p style={{ margin: '0 0 8px' }}>
        <a
          href={`/e/${eventId}/redeem`}
          style={{ fontSize: 14, fontWeight: 700, color: '#475569' }}
        >
          ←
        </a>
      </p>
      <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>
        💬 {redeemText(locale, 'chatTitle')}
        {summary && summary.totalUnread > 0 && (
          <span
            style={{
              marginLeft: 8,
              backgroundColor: '#dc2626',
              color: '#fff',
              fontSize: 12.5,
              fontWeight: 800,
              borderRadius: 999,
              padding: '2px 9px',
              verticalAlign: 'middle',
            }}
          >
            {summary.totalUnread}
          </span>
        )}
      </h1>

      {loadFailed && (
        <p style={{ fontSize: 14, color: '#b91c1c', marginTop: 14 }}>
          {redeemText(locale, 'chatLoadFailed')}
        </p>
      )}

      {summary?.chat.shopMode === 'paid' && (
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: 12,
            padding: '14px 16px',
            marginTop: 14,
          }}
        >
          <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>
            {redeemText(locale, 'chatActivateTitle')}
            {summary.exhibitor.chatActive && (
              <span
                style={{
                  marginLeft: 8,
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#166534',
                }}
              >
                {redeemText(locale, 'chatActiveLabel')}
              </span>
            )}
          </h2>
          <p style={{ fontSize: 13.5, lineHeight: 1.7, marginTop: 8 }}>
            {redeemText(locale, 'chatActivateNote')}
            {summary.chat.shopChatPrice != null &&
              ` ¥${summary.chat.shopChatPrice.toLocaleString()}`}
          </p>
          <button
            type="button"
            style={smallButtonStyle}
            disabled={busy}
            onClick={() =>
              void toggleActive(!summary.exhibitor.chatActive)
            }
          >
            {summary.exhibitor.chatActive
              ? redeemText(locale, 'chatDeactivateButton')
              : redeemText(locale, 'chatActivateButton')}
          </button>
        </section>
      )}

      {summary?.chat.organizerShopEnabled && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void startOrganizerThread()}
          style={{
            display: 'block',
            width: '100%',
            marginTop: 14,
            padding: '12px 14px',
            fontSize: 14.5,
            fontWeight: 700,
            textAlign: 'left',
            borderRadius: 12,
            border: '1px solid #e2e8f0',
            backgroundColor: '#ffffff',
            cursor: 'pointer',
          }}
        >
          ✉️ {redeemText(locale, 'chatFromOrganizer')}
        </button>
      )}

      {summary && summary.threads.length === 0 && (
        <p style={{ fontSize: 14, color: '#64748b', marginTop: 14 }}>
          {redeemText(locale, 'chatInboxEmpty')}
        </p>
      )}
      {summary?.threads.map((thread) => (
        <button
          key={thread.id}
          type="button"
          onClick={() => setSelectedId(thread.id)}
          style={{
            display: 'block',
            width: '100%',
            textAlign: 'left',
            marginTop: 10,
            padding: '12px 14px',
            borderRadius: 12,
            border: '1px solid #e2e8f0',
            backgroundColor:
              thread.id === selectedId ? '#ecfdf5' : '#ffffff',
            cursor: 'pointer',
          }}
        >
          <span style={{ fontSize: 14.5, fontWeight: 700 }}>
            {threadTitle(thread)}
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
        </button>
      ))}

      {selectedThread && (
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: 12,
            padding: '14px 16px',
            marginTop: 14,
          }}
        >
          <h2 style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
            {threadTitle(selectedThread)}
          </h2>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginTop: 12,
            }}
          >
            {messages.map((message) => {
              const mine = message.sender === 'exhibitor';
              return (
                <div
                  key={message.id}
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    maxWidth: '82%',
                  }}
                >
                  {!mine && message.senderName && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: '#64748b',
                        marginBottom: 2,
                      }}
                    >
                      {message.senderName}
                    </div>
                  )}
                  <div
                    style={{
                      backgroundColor: mine ? '#19b8a6' : '#f1f5f9',
                      color: mine ? '#ffffff' : '#0f172a',
                      borderRadius: 14,
                      padding: '8px 12px',
                      fontSize: 14,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {message.text}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <input
              type="text"
              value={draft}
              maxLength={1000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendReply();
              }}
              placeholder={redeemText(locale, 'chatMessagePlaceholder')}
              style={{
                flex: 1,
                padding: '10px 12px',
                fontSize: 14,
                borderRadius: 999,
                border: '1px solid #cbd5e1',
              }}
            />
            <button
              type="button"
              disabled={busy || !draft.trim()}
              onClick={() => void sendReply()}
              style={{
                padding: '10px 18px',
                fontSize: 14,
                fontWeight: 800,
                borderRadius: 999,
                border: 'none',
                backgroundColor: '#19b8a6',
                color: '#ffffff',
                cursor: 'pointer',
              }}
            >
              {redeemText(locale, 'chatSend')}
            </button>
          </div>
        </section>
      )}

      {summary?.roomAvailable && (
        <section
          style={{
            backgroundColor: '#ffffff',
            borderRadius: 12,
            padding: '14px 16px',
            marginTop: 14,
          }}
        >
          <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>
            {redeemText(locale, 'chatOpenRoomTitle')}
          </h2>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginTop: 10,
            }}
          >
            {roomMessages.map((message) => (
              <div
                key={message.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 10,
                  border: '1px solid #e2e8f0',
                  backgroundColor: message.hidden ? '#f8fafc' : '#ffffff',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: '#475569',
                    }}
                  >
                    {message.senderName}
                  </span>
                  {message.hidden && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: '#b91c1c',
                      }}
                    >
                      {redeemText(locale, 'chatHiddenLabel')}
                    </span>
                  )}
                  <span
                    style={{
                      display: 'block',
                      fontSize: 14,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {message.text}
                  </span>
                </div>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() => void setRoomHidden(message, !message.hidden)}
                >
                  {message.hidden
                    ? redeemText(locale, 'chatShow')
                    : redeemText(locale, 'chatHide')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {actionMessage && (
        <p style={{ fontSize: 13.5, color: '#b91c1c', marginTop: 12 }}>
          {actionMessage}
        </p>
      )}
    </main>
  );
}
