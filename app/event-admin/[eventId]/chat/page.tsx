'use client';

// app/event-admin/[eventId]/chat/page.tsx
// 主催者のチャット専用画面（LINE風）。左にスレッド一覧（参拝者からの
// 問い合わせ＋出店者との専用チャット、未読バッジ付き）、右に会話と
// 返信欄。下段にオープンチャットのモデレーション（非表示／再表示）。
// チャットの出し方の設定は特設サイト設定の「チャット」エリア。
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
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import {
  ChatMessages,
  type ChatMessageItem,
} from '@/components/ChatMessages';
import { ChatComposer } from '@/components/ChatComposer';
import { AdminShell } from '@/components/AdminShell';
import { CapWarningBanner } from '@/components/CapWarningBanner';
import { AdminNav } from '../AdminNav';
import {
  SiteLoginForm,
  siteCardStyle,
  useSiteCallApi,
} from '../site/site-admin-common';

interface ThreadItem {
  id: string;
  pairType: string;
  memberId: string | null;
  memberName: string;
  exhibitorId: string | null;
  exhibitorName: string | null;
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
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  createdAt: string;
}

interface OpenMessageItem {
  id: string;
  memberId: string;
  senderName: string;
  text: string;
  hidden: boolean;
  createdAt: string;
}

interface ExhibitorItem {
  id: string;
  name: string;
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

export default function EventChatAdminPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locale, setLocale] = useAdminLocale();
  const [eventName, setEventName] = useState('');
  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [exhibitors, setExhibitors] = useState<ExhibitorItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newShopId, setNewShopId] = useState('');
  const [modRoom, setModRoom] = useState('site');
  const [modMessages, setModMessages] = useState<OpenMessageItem[]>([]);

  const callApi = useSiteCallApi(user, locale);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadThreads = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/inbox`);
      setThreads((data.threads as ThreadItem[]) ?? []);
    } catch {
      // 一覧の失敗は静かに（画面は止めない）
    }
  }, [user, eventId, callApi]);

  const loadMessages = useCallback(async () => {
    if (!user || !selectedId) return;
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedId}`,
      );
      setMessages((data.messages as MessageItem[]) ?? []);
    } catch {
      // 会話の失敗は静かに
    }
  }, [user, eventId, selectedId, callApi]);

  const loadModeration = useCallback(async () => {
    if (!user) return;
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/moderation?roomId=${encodeURIComponent(modRoom)}`,
      );
      setModMessages((data.messages as OpenMessageItem[]) ?? []);
    } catch {
      // モデレーションの失敗は静かに
    }
  }, [user, eventId, modRoom, callApi]);

  useEffect(() => {
    if (!user) return;
    void loadThreads();
    (async () => {
      try {
        const [eventData, exhibitorData] = await Promise.all([
          callApi(`/api/events/${eventId}`).catch(() => null),
          callApi(`/api/events/${eventId}/exhibitors`).catch(() => null),
        ]);
        if (typeof eventData?.event?.name === 'string') {
          setEventName(eventData.event.name);
        }
        if (Array.isArray(exhibitorData?.exhibitors)) {
          setExhibitors(
            (exhibitorData.exhibitors as Array<{ id: string; name: string }>)
              .filter((e) => typeof e.id === 'string')
              .map((e) => ({ id: e.id, name: e.name })),
          );
        }
      } catch {
        // 失敗しても画面は止めない
      }
    })();
    const timer = setInterval(() => void loadThreads(), 15000);
    return () => clearInterval(timer);
  }, [user, eventId, callApi, loadThreads]);

  useEffect(() => {
    void loadMessages();
    if (!selectedId) return;
    const timer = setInterval(() => void loadMessages(), 5000);
    return () => clearInterval(timer);
  }, [loadMessages, selectedId]);

  useEffect(() => {
    void loadModeration();
  }, [loadModeration]);

  const selectedThread = threads.find((t) => t.id === selectedId) ?? null;

  const threadTitle = (thread: ThreadItem): string => {
    if (thread.pairType === 'exhibitor-organizer') {
      return `${adminText(locale, 'chatThreadFromShop')}: ${thread.exhibitorName ?? ''}`;
    }
    if (thread.pairType === 'member-exhibitor') {
      return `${thread.memberName || adminText(locale, 'chatThreadFromCustomer')} → ${thread.exhibitorName ?? ''}`;
    }
    return thread.memberName || adminText(locale, 'chatThreadFromCustomer');
  };

  const sendReply = async (
    text: string,
    imageUrl: string | null,
  ): Promise<boolean> => {
    if (!selectedId || busy) return false;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, imageUrl }),
        },
      );
      if (data.error) {
        setError(String(data.error));
        return false;
      }
      await Promise.all([loadMessages(), loadThreads()]);
      return true;
    } catch {
      setError(adminText(locale, 'saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const uploadImage = async (file: File): Promise<string> => {
    if (!user) throw new Error('login required');
    const idToken = await user.getIdToken();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/events/${eventId}/chat/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.url !== 'string') {
      throw new Error('upload failed');
    }
    return data.url as string;
  };

  const translateMessage = async (
    item: ChatMessageItem,
  ): Promise<string | null> => {
    if (!selectedId) return null;
    try {
      const data = await callApi(`/api/events/${eventId}/chat/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'thread',
          threadId: selectedId,
          messageId: item.id,
          locale,
        }),
      });
      return typeof data.translated === 'string' ? data.translated : null;
    } catch {
      return null;
    }
  };

  const toggleStatus = async () => {
    if (!selectedThread || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedThread.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: selectedThread.status === 'open' ? 'closed' : 'open',
          }),
        },
      );
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadThreads();
    } catch {
      setError(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const startShopThread = async () => {
    if (!newShopId || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/inbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exhibitorId: newShopId }),
      });
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadThreads();
      if (typeof data.thread?.id === 'string') {
        setSelectedId(data.thread.id);
      }
    } catch {
      setError(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const setHidden = async (message: OpenMessageItem, hidden: boolean) => {
    setError('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/moderation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: modRoom,
          messageId: message.id,
          hidden,
        }),
      });
      if (data.error) {
        setError(String(data.error));
        return;
      }
      await loadModeration();
    } catch {
      setError(adminText(locale, 'saveFailed'));
    }
  };

  if (!authReady) return null;
  if (!user) {
    return <SiteLoginForm locale={locale} onLocaleChange={setLocale} />;
  }

  return (
    <AdminShell
      locale={locale}
      email={user.email}
      onLogout={() => void signOut(auth)}
      languageSelect={<AdminLanguageSelect locale={locale} onChange={setLocale} />}
      nav={
        <AdminNav
          eventId={eventId}
          eventName={eventName}
          current="⑩"
          locale={locale}
        />
      }
    >
        <CapWarningBanner locale={locale} />
        <h1 style={adminPageTitleStyle}>
          {adminText(locale, 'chatInboxTitle')}
          {eventName ? `（${eventName}）` : ''}
        </h1>
        {error && <p style={adminErrorTextStyle}>{error}</p>}

        <div
          style={{
            display: 'flex',
            gap: 16,
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            marginTop: 12,
          }}
        >
          {/* スレッド一覧 */}
          <section
            style={{
              ...siteCardStyle,
              width: 320,
              maxWidth: '100%',
              padding: '10px 12px',
            }}
          >
            {threads.length === 0 && (
              <p style={{ fontSize: 13.5, color: '#64748b', margin: 8 }}>
                {adminText(locale, 'chatInboxEmpty')}
              </p>
            )}
            {threads.map((thread) => (
              <button
                key={thread.id}
                type="button"
                onClick={() => setSelectedId(thread.id)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '10px 10px',
                  borderRadius: 10,
                  border: 'none',
                  backgroundColor:
                    thread.id === selectedId ? '#ecfdf5' : 'transparent',
                  cursor: 'pointer',
                  borderBottom: '1px solid #f1f5f9',
                }}
              >
                <span style={{ fontSize: 14, fontWeight: 700 }}>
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
                  {thread.status === 'closed' && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: 11.5,
                        color: '#64748b',
                        fontWeight: 700,
                      }}
                    >
                      {adminText(locale, 'chatClosedLabel')}
                    </span>
                  )}
                </span>
                {thread.lastMessageText && (
                  <span
                    style={{
                      display: 'block',
                      fontSize: 12.5,
                      color: '#64748b',
                      marginTop: 3,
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

            <div style={{ marginTop: 14 }}>
              <label style={{ fontSize: 13, fontWeight: 700 }}>
                {adminText(locale, 'chatNewShopThread')}
                <select
                  value={newShopId}
                  onChange={(e) => setNewShopId(e.target.value)}
                  style={{
                    display: 'block',
                    width: '100%',
                    marginTop: 6,
                    padding: '8px 10px',
                    fontSize: 14,
                    borderRadius: 10,
                    border: '1px solid #cbd5e1',
                  }}
                >
                  <option value="">—</option>
                  {exhibitors.map((exhibitor) => (
                    <option key={exhibitor.id} value={exhibitor.id}>
                      {exhibitor.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                style={{ ...smallButtonStyle, marginTop: 8 }}
                disabled={!newShopId || busy}
                onClick={() => void startShopThread()}
              >
                {adminText(locale, 'chatStartButton')}
              </button>
            </div>
          </section>

          {/* 会話 */}
          <section
            style={{ ...siteCardStyle, flex: 1, minWidth: 300, padding: '14px 16px' }}
          >
            {!selectedThread && (
              <p style={{ fontSize: 13.5, color: '#64748b', margin: 0 }}>
                {adminText(locale, 'chatInboxEmpty')}
              </p>
            )}
            {selectedThread && (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <h2 style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
                    {threadTitle(selectedThread)}
                  </h2>
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={busy}
                    onClick={() => void toggleStatus()}
                  >
                    {selectedThread.status === 'open'
                      ? adminText(locale, 'chatCloseThread')
                      : adminText(locale, 'chatReopenThread')}
                  </button>
                </div>
                <div
                  style={{
                    marginTop: 14,
                    maxHeight: 480,
                    overflowY: 'auto',
                  }}
                >
                  <ChatMessages
                    locale={locale}
                    dict="admin"
                    tone="light"
                    messages={messages.map((message) => {
                      const mine =
                        message.sender === 'organizer' ||
                        (selectedThread.pairType === 'member-exhibitor' &&
                          message.sender === 'exhibitor');
                      return {
                        id: message.id,
                        mine,
                        icon:
                          message.sender === 'ai'
                            ? '🤖'
                            : message.sender === 'exhibitor'
                              ? '🏮'
                              : '👤',
                        senderName:
                          message.sender === 'ai'
                            ? adminText(locale, 'chatSenderAiLabel')
                            : message.sender === 'exhibitor'
                              ? (selectedThread.exhibitorName ?? '')
                              : message.senderName ||
                                selectedThread.memberName,
                        text: message.text,
                        imageUrl: message.imageUrl,
                        translations: message.translations,
                      } satisfies ChatMessageItem;
                    })}
                    onTranslate={translateMessage}
                  />
                </div>
                {selectedThread.pairType !== 'member-exhibitor' && (
                  <div style={{ marginTop: 14 }}>
                    <ChatComposer
                      locale={locale}
                      dict="admin"
                      tone="light"
                      placeholder={adminText(locale, 'chatReplyPlaceholder')}
                      sendLabel={adminText(locale, 'chatReplySend')}
                      disabled={busy}
                      onSend={sendReply}
                      uploadImage={uploadImage}
                    />
                  </div>
                )}
                {selectedThread.pairType === 'member-exhibitor' && (
                  <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 12 }}>
                    {adminText(locale, 'chatModerationNote')}
                  </p>
                )}
              </>
            )}
          </section>
        </div>

        {/* オープンチャットのモデレーション */}
        <h2
          style={{ fontSize: 16, fontWeight: 800, marginTop: 28, marginBottom: 4 }}
        >
          {adminText(locale, 'chatModerationTitle')}
        </h2>
        <section style={{ ...siteCardStyle, padding: '14px 16px', marginTop: 8 }}>
          <select
            value={modRoom}
            onChange={(e) => setModRoom(e.target.value)}
            style={{
              padding: '8px 10px',
              fontSize: 14,
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              minWidth: 220,
            }}
          >
            <option value="site">{adminText(locale, 'chatOpenLabel')}</option>
            {exhibitors.map((exhibitor) => (
              <option key={exhibitor.id} value={exhibitor.id}>
                {exhibitor.name}
              </option>
            ))}
          </select>
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {modMessages.length === 0 && (
              <p style={{ fontSize: 13.5, color: '#64748b', margin: 0 }}>
                {adminText(locale, 'chatInboxEmpty')}
              </p>
            )}
            {modMessages.map((message) => (
              <div
                key={message.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 10,
                  backgroundColor: message.hidden ? '#f8fafc' : '#ffffff',
                  border: '1px solid #e2e8f0',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: '#475569' }}>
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
                      {adminText(locale, 'chatHiddenLabel')}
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
                  onClick={() => void setHidden(message, !message.hidden)}
                >
                  {message.hidden
                    ? adminText(locale, 'chatShowAction')
                    : adminText(locale, 'chatHideAction')}
                </button>
              </div>
            ))}
          </div>
        </section>
    </AdminShell>
  );
}
