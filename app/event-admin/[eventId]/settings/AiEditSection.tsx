'use client';

// app/event-admin/[eventId]/settings/AiEditSection.tsx
// イベント設定ページ内の「AI編集連携」セクション。
// 主催者が AI編集キーを発行・失効し、
// AI が行った編集の履歴を見るための画面部品。
// 発行直後だけ、1回限り・24時間期限の連携URLと、キー入りの
// 接続メッセージ（URLを開けないAI向け）を表示する（再表示はできない）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  buildAiConnectUrl,
  buildAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  adminFeedbackStyle,
} from '@/components/AdminBrand';

interface AiEditKeyItem {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

interface AiEditLogItem {
  id: string;
  keyId: string;
  keyLabel: string;
  action: string;
  target: string;
  summary: string;
  at: string | null;
}

type CallApi = (path: string, init?: RequestInit) => Promise<any>;

const VIOLET = '#B3352B';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #D9D4EC',
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(179, 53, 43, 0.25)',
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const dangerButtonStyle: React.CSSProperties = {
  ...smallButtonStyle,
  border: '1px solid #fca5a5',
  color: '#b91c1c',
};

const badgeStyle = (active: boolean): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  padding: '3px 9px',
  borderRadius: 999,
  backgroundColor: active ? '#dcfce7' : '#e2e8f0',
  color: active ? '#166534' : '#475569',
});

function formatDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ja-JP');
}

export function AiEditSection({
  eventId,
  locale,
  callApi,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
}) {
  const [keys, setKeys] = useState<AiEditKeyItem[]>([]);
  const [logs, setLogs] = useState<AiEditLogItem[]>([]);
  const [label, setLabel] = useState('');
  const [connectToken, setConnectToken] = useState<string | null>(null);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [urlCopied, setUrlCopied] = useState(false);
  const [messageCopied, setMessageCopied] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [keysData, logsData] = await Promise.all([
        callApi(`/api/events/${eventId}/ai-edit-keys`).catch(() => ({
          keys: [],
        })),
        callApi(`/api/events/${eventId}/ai-edit-logs`).catch(() => ({
          logs: [],
        })),
      ]);
      setKeys((keysData.keys as AiEditKeyItem[]) ?? []);
      setLogs((logsData.logs as AiEditLogItem[]) ?? []);
    } catch {
      // 一覧の取得失敗はセクションを空のままにする（設定ページ本体は止めない）
    }
  }, [callApi, eventId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleIssue = async () => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = await callApi(`/api/events/${eventId}/ai-edit-keys`, {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
      setConnectToken(
        typeof data.connectToken === 'string' ? data.connectToken : null,
      );
      setIssuedKey(typeof data.key === 'string' ? data.key : null);
      setUrlCopied(false);
      setMessageCopied(false);
      setLabel('');
      void loadAll();
    } catch {
      setError(adminText(locale, 'aiEditActionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (key: AiEditKeyItem) => {
    if (!window.confirm(adminText(locale, 'aiEditConfirmRevoke'))) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/ai-edit-keys/${key.id}`, {
        method: 'DELETE',
      });
      void loadAll();
    } catch {
      setError(adminText(locale, 'aiEditActionFailed'));
    } finally {
      setBusy(false);
    }
  };

  // AI連携URL（2026-12-24）: 発行直後に1回限り・24時間期限のURLを
  // 1つ出し、主催者はこれをコピーして自分の AI に渡すだけ。
  const connectUrl =
    connectToken && typeof window !== 'undefined'
      ? buildAiConnectUrl({ origin: window.location.origin, key: connectToken })
      : null;

  const handleCopyConnectUrl = async () => {
    if (!connectUrl) return;
    try {
      await navigator.clipboard.writeText(connectUrl);
      // コピーしたらURL表示は消える（2026-12-24 石井さん決定）。
      // 接続メッセージは残す（AIがURLを開けなかった時に貼り直せる）。
      setConnectToken(null);
      setUrlCopied(true);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  // 発行直後のキー入り「接続メッセージ」。連携URLを開けないAIには、
  // 主催者がこの文をそのまま貼るだけで接続できる（ガイドはAIが
  // 自分で読みに行く）。キーの平文がある今だけ組み立てられる。
  const connectionMessage =
    issuedKey && typeof window !== 'undefined'
      ? buildAiConnectionMessage({
          origin: window.location.origin,
          eventId,
          key: issuedKey,
        })
      : null;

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

  return (
    <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
      <label style={labelStyle}>
        {adminText(locale, 'aiEditLabelLabel')}
        <input
          style={inputStyle}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={adminText(locale, 'aiEditLabelPlaceholder')}
        />
      </label>
      <button
        onClick={() => void handleIssue()}
        disabled={busy}
        style={primaryButtonStyle}
      >
        {adminText(locale, 'aiEditIssueButton')}
      </button>
      {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}
      {error && (
        <p style={{ ...adminFeedbackStyle, color: '#b91c1c' }}>{error}</p>
      )}

      {(connectToken || issuedKey) && (
        <div
          style={{
            marginTop: 16,
            padding: 16,
            borderRadius: 12,
            backgroundColor: '#fffbeb',
            border: '1px solid #fde68a',
          }}
        >
          {connectUrl && (
            <div>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>
                {adminText(locale, 'aiEditConnectUrlLabel')}
              </span>
              <code
                style={{
                  display: 'block',
                  fontSize: 13,
                  wordBreak: 'break-all',
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '10px 12px',
                  marginTop: 8,
                }}
              >
                {connectUrl}
              </code>
              <button
                onClick={() => void handleCopyConnectUrl()}
                style={{
                  ...primaryButtonStyle,
                  display: 'block',
                  width: '100%',
                  marginTop: 10,
                  padding: '14px 22px',
                  fontSize: 16,
                }}
              >
                {adminText(locale, 'aiEditCopyConnectUrlButton')}
              </button>
              <p
                style={{
                  fontSize: 12.5,
                  color: '#92400e',
                  lineHeight: 1.7,
                  margin: '10px 0 0',
                }}
              >
                {adminText(locale, 'aiEditConnectUrlNote')}
              </p>
            </div>
          )}
          {urlCopied && !connectToken && (
            <p style={{ ...adminFeedbackStyle, marginTop: 0 }}>
              {adminText(locale, 'aiEditCopied')}
            </p>
          )}
          {connectionMessage && (
            <div style={{ marginTop: connectUrl ? 20 : 12 }}>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>
                {adminText(locale, 'aiEditConnectMessageLabel')}
              </span>
              <p
                style={{
                  fontSize: 12.5,
                  color: '#92400e',
                  lineHeight: 1.7,
                  margin: '6px 0 0',
                }}
              >
                {adminText(locale, 'aiEditConnectMessageNote')}
              </p>
              <pre
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '10px 12px',
                  marginTop: 8,
                  fontFamily: 'inherit',
                }}
              >
                {connectionMessage}
              </pre>
              <button
                onClick={() => void handleCopyMessage()}
                style={{
                  display: 'block',
                  width: '100%',
                  marginTop: 10,
                  padding: '12px 22px',
                  fontSize: 15,
                  fontWeight: 700,
                  backgroundColor: messageCopied ? '#dcfce7' : '#ffffff',
                  color: messageCopied ? '#166534' : VIOLET,
                  border: `1px solid ${VIOLET}`,
                  borderRadius: 12,
                  cursor: 'pointer',
                }}
              >
                {messageCopied
                  ? adminText(locale, 'aiEditCopied')
                  : adminText(locale, 'aiEditCopyMessageButton')}
              </button>
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 24 }}>
        {keys.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b' }}>
            {adminText(locale, 'aiEditKeysEmpty')}
          </p>
        ) : (
          keys.map((key) => (
            <div
              key={key.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                padding: '10px 0',
                borderTop: '1px solid #e2e8f0',
              }}
            >
              <div style={{ fontSize: 13 }}>
                <span style={{ fontWeight: 700 }}>{key.label || 'AI'}</span>{' '}
                <span style={badgeStyle(!key.revoked)}>
                  {key.revoked
                    ? adminText(locale, 'aiEditRevokedBadge')
                    : adminText(locale, 'aiEditActiveBadge')}
                </span>
                <div style={{ color: '#64748b', marginTop: 3 }}>
                  {formatDateTime(key.createdAt)}
                  {' ／ '}
                  {adminText(locale, 'aiEditLastUsedLabel')}：
                  {key.lastUsedAt
                    ? formatDateTime(key.lastUsedAt)
                    : adminText(locale, 'aiEditNeverUsed')}
                </div>
              </div>
              {!key.revoked && (
                <button
                  onClick={() => void handleRevoke(key)}
                  disabled={busy}
                  style={dangerButtonStyle}
                >
                  {adminText(locale, 'aiEditRevokeButton')}
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <h3 style={{ fontSize: 14, fontWeight: 800, marginTop: 28, marginBottom: 6 }}>
        {adminText(locale, 'aiEditLogsTitle')}
      </h3>
      {logs.length === 0 ? (
        <p style={{ fontSize: 13, color: '#64748b' }}>
          {adminText(locale, 'aiEditLogsEmpty')}
        </p>
      ) : (
        logs.map((log) => (
          <div
            key={log.id}
            style={{
              padding: '8px 0',
              borderTop: '1px solid #e2e8f0',
              fontSize: 13,
            }}
          >
            <div style={{ color: '#64748b', fontSize: 12 }}>
              {formatDateTime(log.at)}
              {log.keyLabel ? ` ／ ${log.keyLabel}` : ''}
            </div>
            <div>{log.summary}</div>
          </div>
        ))
      )}
    </div>
  );
}
