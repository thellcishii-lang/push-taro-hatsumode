'use client';

// app/e/[eventId]/chat/open/[roomId]/page.tsx
// オープンチャット（公開ルーム）。サイト全体ルーム（roomId = 'site'）と
// 出店者ルーム（roomId = 出店者ID）。誰でも読める。投稿には端末認証と
// イベント登録が必要。表示名は任意入力で端末にだけ保存する。
// 並びは LINE と同じ: 自分の投稿は右、他の人の投稿は左に
// アイコン＋名前付き。ヘッダーはルーム名（全体／店舗名）。
// 下部は LINE 式の入力欄で、画像メッセージも送れる。
// 他の人の文には「翻訳」タップがあり、押したときだけ翻訳が出る。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase-client';
import { ensureVisitorUser } from '@/lib/visitor-session';
import { normalizeLocale, type Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import {
  ChatMessages,
  type ChatMessageItem,
} from '@/components/ChatMessages';
import { ChatComposer } from '@/components/ChatComposer';
import { adContainerStyle } from '@/components/AdsPublic';

interface OpenMessage {
  id: string;
  name: string;
  senderName: string;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
  mine: boolean;
  createdAt: string;
}

const containerStyle: React.CSSProperties = {
  ...adContainerStyle,
  backgroundColor: '#f8fafc',
};

export default function OpenChatRoomPage() {
  const params = useParams<{ eventId: string; roomId: string }>();
  const { eventId, roomId } = params;
  const [locale, setLocale] = useState<Locale>('ja');
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<OpenMessage[]>([]);
  const [exhibitorName, setExhibitorName] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');

  useEffect(() => {
    try {
      const storedLocale = window.localStorage.getItem(`event-locale:${eventId}`);
      if (storedLocale) setLocale(normalizeLocale(storedLocale));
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

  const load = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (user) {
        const idToken = await user.getIdToken();
        headers.Authorization = `Bearer ${idToken}`;
      }
      const res = await fetch(`/api/events/${eventId}/chat/open/${roomId}`, {
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setExhibitorName(
        typeof data.exhibitorName === 'string' ? data.exhibitorName : null,
      );
      setMessages(
        [...(data.messages as OpenMessage[])].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      );
    } catch {
      setLoadFailed(true);
    }
  }, [user, eventId, roomId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [load]);

  const uploadImage = async (file: File): Promise<string> => {
    if (!user) throw new Error('not signed in');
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

  const send = async (
    text: string,
    imageUrl: string | null,
  ): Promise<boolean> => {
    if (!user) return false;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/open/${roomId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ text, imageUrl, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(
          typeof data.error === 'string'
            ? data.error
            : uiText(locale, 'chatSendFailed'),
        );
        return false;
      }
      setMessage('');
      try {
        window.localStorage.setItem(`event-chat-name:${eventId}`, name);
      } catch {
        // 保存できなくても続行する
      }
      setMessages((prev) => [
        ...prev,
        { ...(data.message as OpenMessage), mine: true },
      ]);
      return true;
    } catch {
      setMessage(uiText(locale, 'chatSendFailed'));
      return false;
    }
  };

  const translate = async (item: ChatMessageItem): Promise<string | null> => {
    if (!user) return null;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/chat/translate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          scope: 'open',
          roomId,
          messageId: item.id,
          locale,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.translated !== 'string') return null;
      return data.translated as string;
    } catch {
      return null;
    }
  };

  const isSiteRoom = roomId === 'site';
  const roomTitle = isSiteRoom
    ? uiText(locale, 'chatOpenSiteTitle')
    : exhibitorName
      ? `${exhibitorName}｜${uiText(locale, 'chatOpenShopTitle')}`
      : uiText(locale, 'chatOpenShopTitle');

  const items: ChatMessageItem[] = messages.map((m) => ({
    id: m.id,
    mine: m.mine,
    icon: '💬',
    senderName: m.senderName || m.name,
    text: m.text,
    imageUrl: m.imageUrl,
    translations: m.translations,
  }));

  return (
    <main style={containerStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <a
          href={`/e/${eventId}/chat`}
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
        <h1
          style={{
            fontSize: 17,
            fontWeight: 800,
            margin: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {roomTitle}
        </h1>
      </div>

      <div style={{ marginTop: 16 }}>
        <ChatMessages
          locale={locale}
          dict="ui"
          tone="light"
          messages={items}
          onTranslate={translate}
        />
      </div>
      {messages.length === 0 && !loadFailed && (
        <p style={{ fontSize: 13.5, color: '#64748b', marginTop: 12 }}>
          {uiText(locale, 'chatOpenEmpty')}
        </p>
      )}
      {loadFailed && (
        <p style={{ fontSize: 13.5, color: '#b91c1c', marginTop: 12 }}>
          {uiText(locale, 'chatLoadFailed')}
        </p>
      )}

      <div
        style={{
          position: 'sticky',
          bottom: 0,
          backgroundColor: '#f8fafc',
          padding: '10px 0 4px',
          marginTop: 16,
        }}
      >
        <label
          style={{
            display: 'block',
            fontSize: 12.5,
            color: '#64748b',
            marginBottom: 8,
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
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              boxSizing: 'border-box',
            }}
          />
        </label>
        <ChatComposer
          locale={locale}
          dict="ui"
          tone="light"
          placeholder={uiText(locale, 'chatMessagePlaceholder')}
          sendLabel={uiText(locale, 'chatSend')}
          onSend={send}
          uploadImage={uploadImage}
        />
        {message && (
          <p style={{ fontSize: 13, color: '#b91c1c', margin: '8px 0 0' }}>
            {message}
          </p>
        )}
      </div>
    </main>
  );
}
