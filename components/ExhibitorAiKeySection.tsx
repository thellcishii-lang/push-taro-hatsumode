'use client';

// components/ExhibitorAiKeySection.tsx
// 出店者・広告主の「自分専用AIキー」の発行・失効エリア。
// 主催者のAI設定（AiEditSection）と同じ作法: 発行した時だけ、
// 1回限り・24時間期限の連携URLと、キー入りの接続メッセージ
// （URLを開けないAI向け）を一度だけ表示する。
// キーの権限は自分のレコードだけ（lib/exhibitor-ai-key.ts）。
// 固定文は lib/ui-text.ts の REDEEM_TEXT（本人の言語で出す）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { redeemText } from '@/lib/ui-text';
import {
  buildAiConnectUrl,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';
import { redeemPrimaryButtonShadow } from '@/components/redeem-button-styles';

type CallApi = (path: string, init?: RequestInit) => Promise<unknown>;

interface AiKeyItem {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

const VIOLET = '#B3352B';

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 15,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

function formatDateTime(value: string | null, locale: Locale): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ExhibitorAiKeySection({
  eventId,
  locale,
  callApi,
  kind,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
  kind: 'shop' | 'advertiser';
}) {
  const [keys, setKeys] = useState<AiKeyItem[] | null>(null);
  const [label, setLabel] = useState('');
  const [connectToken, setConnectToken] = useState('');
  const [issuedKey, setIssuedKey] = useState('');
  const [issuedExhibitorId, setIssuedExhibitorId] = useState('');
  const [urlCopied, setUrlCopied] = useState(false);
  const [messageCopied, setMessageCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // AI連携URL（2026-12-24）: 発行直後に1回限り・24時間期限のURLを
  // 1つ出し、本人はこれをコピーして自分の AI に渡すだけ。
  const connectUrl = connectToken
    ? buildAiConnectUrl({ origin: window.location.origin, key: connectToken })
    : '';

  const handleCopyConnectUrl = async () => {
    if (!connectUrl) return;
    try {
      await navigator.clipboard.writeText(connectUrl);
      // コピーしたらURL表示は消える（2026-12-24 石井さん決定）。
      // 接続メッセージは残す（AIがURLを開けなかった時に貼り直せる）。
      setConnectToken('');
      setUrlCopied(true);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  // 発行直後のキー入り「接続メッセージ」。連携URLを開けないAIには、
  // 本人がこの文をそのまま貼るだけで接続できる（ガイドはAIが
  // 自分で読みに行く）。キーの平文がある今だけ組み立てられる。
  const connectionMessage = issuedKey
    ? buildExhibitorAiConnectionMessage({
        origin: window.location.origin,
        kind,
        key: issuedKey,
        eventId,
        exhibitorId: issuedExhibitorId || null,
      })
    : '';

  const handleCopyMessage = async () => {
    if (!connectionMessage) return;
    try {
      await navigator.clipboard.writeText(connectionMessage);
      setMessageCopied(true);
      window.setTimeout(() => setMessageCopied(false), 2000);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/exhibitor-ai-keys`,
      )) as { keys?: AiKeyItem[] };
      setKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch {
      setKeys(null);
      setError(redeemText(locale, 'aiKeyLoadFailed'));
    }
  }, [callApi, eventId, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleIssue = async () => {
    setBusy(true);
    setError('');
    setConnectToken('');
    setIssuedKey('');
    setIssuedExhibitorId('');
    setUrlCopied(false);
    setMessageCopied(false);
    try {
      const data = (await callApi(
        `/api/events/${eventId}/exhibitor-ai-keys`,
        {
          method: 'POST',
          body: JSON.stringify({ label: label.trim() || undefined }),
        },
      )) as {
        connectToken?: string;
        key?: string;
        exhibitorId?: string;
      };
      if (typeof data.connectToken === 'string' && data.connectToken) {
        setConnectToken(data.connectToken);
      }
      if (typeof data.key === 'string' && data.key) {
        setIssuedKey(data.key);
      }
      if (typeof data.exhibitorId === 'string' && data.exhibitorId) {
        setIssuedExhibitorId(data.exhibitorId);
      }
      setLabel('');
      await load();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'aiKeyIssueFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    setBusy(true);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitor-ai-keys/${keyId}`, {
        method: 'DELETE',
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginTop: 14 }}>
      <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7, margin: 0 }}>
        {redeemText(
          locale,
          kind === 'advertiser'
            ? 'aiKeySectionNoteAdvertiser'
            : 'aiKeySectionNoteShop',
        )}
      </p>

      <label
        style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 14 }}
      >
        {redeemText(locale, 'aiKeyLabelLabel')}
        <input
          style={inputStyle}
          value={label}
          maxLength={50}
          placeholder={redeemText(locale, 'aiKeyLabelPlaceholder')}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={() => void handleIssue()}
        disabled={busy}
        style={{
          display: 'block',
          width: '100%',
          marginTop: 12,
          padding: '13px',
          border: 'none',
          borderRadius: 12,
          backgroundColor: VIOLET,
          color: '#ffffff',
          fontWeight: 700,
          fontSize: 15,
          cursor: 'pointer',
          boxShadow: redeemPrimaryButtonShadow,
          opacity: busy ? 0.6 : 1,
        }}
      >
        {redeemText(locale, 'aiKeyIssueButton')}
      </button>

      {(connectToken || issuedKey) && (
        <div style={{ marginTop: 14 }}>
          {connectUrl && (
            <div>
              <p style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>
                {redeemText(locale, 'aiKeyConnectUrlLabel')}
              </p>
              <code
                style={{
                  display: 'block',
                  fontSize: 13,
                  wordBreak: 'break-all',
                  backgroundColor: '#fffbeb',
                  border: '1px solid #e2e8f0',
                  borderRadius: 10,
                  padding: '10px 12px',
                  marginTop: 8,
                }}
              >
                {connectUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyConnectUrl()}
                style={{
                  display: 'block',
                  width: '100%',
                  marginTop: 10,
                  padding: '14px',
                  border: 'none',
                  borderRadius: 12,
                  backgroundColor: VIOLET,
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: 16,
                  cursor: 'pointer',
                  boxShadow: redeemPrimaryButtonShadow,
                }}
              >
                {redeemText(locale, 'aiKeyCopyConnectUrlButton')}
              </button>
              <p
                style={{
                  fontSize: 12.5,
                  color: '#b45309',
                  lineHeight: 1.7,
                  margin: '10px 0 0',
                }}
              >
                {redeemText(locale, 'aiKeyConnectUrlNote')}
              </p>
            </div>
          )}
          {urlCopied && !connectToken && (
            <p style={{ fontSize: 13, color: '#166534', margin: '0' }}>
              {redeemText(locale, 'aiKeyCopiedLabel')}
            </p>
          )}
          {connectionMessage && (
            <div style={{ marginTop: connectUrl ? 20 : 12 }}>
              <p style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>
                {redeemText(locale, 'aiKeyConnectionLabel')}
              </p>
              <p
                style={{
                  fontSize: 12.5,
                  color: '#b45309',
                  lineHeight: 1.7,
                  margin: '6px 0 0',
                }}
              >
                {redeemText(locale, 'aiKeyConnectMessageNote')}
              </p>
              <textarea
                readOnly
                value={connectionMessage}
                rows={12}
                style={{
                  ...inputStyle,
                  fontSize: 13,
                  lineHeight: 1.6,
                  backgroundColor: '#fffbeb',
                  marginTop: 8,
                }}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                onClick={() => void handleCopyMessage()}
                style={{
                  display: 'block',
                  width: '100%',
                  marginTop: 10,
                  padding: '12px',
                  border: `1px solid ${VIOLET}`,
                  borderRadius: 12,
                  backgroundColor: messageCopied ? '#dcfce7' : '#ffffff',
                  color: messageCopied ? '#166534' : VIOLET,
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: 'pointer',
                }}
              >
                {redeemText(
                  locale,
                  messageCopied
                    ? 'aiKeyCopiedLabel'
                    : 'aiKeyCopyMessageButton',
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {error && (
        <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 10 }}>{error}</p>
      )}

      <div style={{ marginTop: 16 }}>
        {keys === null ? null : keys.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
            {redeemText(locale, 'aiKeyListEmpty')}
          </p>
        ) : (
          keys.map((key) => (
            <div
              key={key.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 12px',
                marginTop: 8,
                border: '1px solid #e2e8f0',
                borderRadius: 12,
                backgroundColor: '#ffffff',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 13.5, fontWeight: 700, margin: 0 }}>
                  {key.label || redeemText(locale, 'aiKeySectionTitle')}
                </p>
                <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>
                  {formatDateTime(key.createdAt, locale)}
                </p>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  backgroundColor: key.revoked ? '#e2e8f0' : '#dcfce7',
                  color: key.revoked ? '#475569' : '#166534',
                  flexShrink: 0,
                }}
              >
                {redeemText(
                  locale,
                  key.revoked ? 'aiKeyRevokedLabel' : 'aiKeyActiveLabel',
                )}
              </span>
              {!key.revoked && (
                <button
                  type="button"
                  onClick={() => void handleRevoke(key.id)}
                  disabled={busy}
                  style={{
                    padding: '7px 12px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    borderRadius: 10,
                    border: '1px solid #fca5a5',
                    backgroundColor: '#ffffff',
                    color: '#b91c1c',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  {redeemText(locale, 'aiKeyRevokeButton')}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
