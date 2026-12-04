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
  const [draft, setDraft] = useState('');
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

  const sendReply = async () => {
    const text = draft.trim();
    if (!selectedId || !text || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await callApi(
        `/api/events/${eventId}/chat/inbox/${selectedId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        },
      );
      if (data.error) {
        setError(String(data.error));
        return;
      }
      setDraft('');
      await Promise.all([loadMessages(), loadThreads()]);
    } catch {
      setError(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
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
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    marginTop: 14,
                    maxHeight: 480,
                    overflowY: 'auto',
                  }}
                >
                  {messages.map((message) => {
                    const mine =
                      message.sender === 'organizer' ||
                      (selectedThread.pairType === 'member-exhibitor' &&
                        message.sender === 'exhibitor');
                    return (
                      <div
                        key={message.id}
                        style={{
                          alignSelf: mine ? 'flex-end' : 'flex-start',
                          maxWidth: '82%',
                        }}
                      >
                        {!mine && (
                          <div
                            style={{
                              fontSize: 11.5,
                              color: '#64748b',
                              marginBottom: 2,
                            }}
                          >
                            {message.sender === 'ai'
                              ? `🤖 ${adminText(locale, 'chatSenderAiLabel')}`
                              : message.senderName}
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
                {selectedThread.pairType !== 'member-exhibitor' && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                    <input
                      type="text"
                      value={draft}
                      maxLength={1000}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void sendReply();
                      }}
                      placeholder={adminText(locale, 'chatReplyPlaceholder')}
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
                      {adminText(locale, 'chatReplySend')}
                    </button>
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
