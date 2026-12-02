'use client';

// app/event-admin/[eventId]/site/CustomDomainSection.tsx
// 特設サイト設定画面内の「独自ドメイン」セクション。
// 主催者が自分のドメインを申請し、本家から返る DNS レコードの案内と
// 接続状態を確認し、解除できる画面部品。
// 正は本家（push-taro.com）のレジストリで、この画面は開くたびに
// コンソール API（/api/events/[eventId]/custom-domain）経由で
// 最新の状態を取り直す。署名キーはサーバー側だけが持ち、ここには出ない。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import { adminFeedbackStyle } from '@/components/AdminBrand';
import {
  customDomainDisplayKind,
  isReservedHostname,
  isValidHostname,
  normalizeHostname,
  type CustomDomainDisplayKind,
  type CustomDomainInfo,
} from '@/lib/custom-domain';
import {
  siteCardStyle,
  siteInputStyle,
  siteLabelStyle,
  sitePrimaryButtonStyle,
} from './site-admin-common';

type CallApi = (path: string, init?: RequestInit) => Promise<any>;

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

const badgeStyle = (kind: CustomDomainDisplayKind): React.CSSProperties => {
  const palette: Record<CustomDomainDisplayKind, [string, string]> = {
    active: ['#dcfce7', '#166534'],
    'dns-wait': ['#fef9c3', '#854d0e'],
    applying: ['#e0e7ff', '#3730a3'],
    error: ['#fee2e2', '#991b1b'],
    disabled: ['#e2e8f0', '#475569'],
  };
  const [backgroundColor, color] = palette[kind];
  return {
    fontSize: 11,
    fontWeight: 700,
    padding: '3px 9px',
    borderRadius: 999,
    backgroundColor,
    color,
  };
};

function statusText(locale: Locale, kind: CustomDomainDisplayKind): string {
  switch (kind) {
    case 'active':
      return adminText(locale, 'customDomainStatusActive');
    case 'dns-wait':
      return adminText(locale, 'customDomainStatusDnsWait');
    case 'error':
      return adminText(locale, 'customDomainStatusError');
    case 'disabled':
      return adminText(locale, 'customDomainStatusDisabled');
    default:
      return adminText(locale, 'customDomainStatusApplying');
  }
}

export function CustomDomainSection({
  eventId,
  locale,
  callApi,
  siteEnabled,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
  siteEnabled: boolean;
}) {
  const [domain, setDomain] = useState<CustomDomainInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [hostname, setHostname] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await callApi(`/api/events/${eventId}/custom-domain`);
      setDomain((data.domain as CustomDomainInfo | null) ?? null);
    } catch {
      // 取得できないときは未申請として表示する（セクションは止めない）
      setDomain(null);
    } finally {
      setLoaded(true);
    }
  }, [callApi, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApply = async () => {
    const normalized = normalizeHostname(hostname);
    if (!normalized || !isValidHostname(normalized) || isReservedHostname(normalized)) {
      setError(adminText(locale, 'customDomainHostnameError'));
      return;
    }
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = await callApi(`/api/events/${eventId}/custom-domain`, {
        method: 'POST',
        body: JSON.stringify({ hostname: normalized }),
      });
      setDomain((data.domain as CustomDomainInfo | null) ?? null);
      setHostname('');
      setFeedback(adminText(locale, 'customDomainApplied'));
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : adminText(locale, 'customDomainActionFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!window.confirm(adminText(locale, 'customDomainConfirmRemove'))) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await callApi(`/api/events/${eventId}/custom-domain`, {
        method: 'DELETE',
      });
      setFeedback(adminText(locale, 'customDomainRemoved'));
      await load();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : adminText(locale, 'customDomainActionFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (value: string, index: number) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(null), 2000);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  const kind = domain ? customDomainDisplayKind(domain) : null;
  const showForm = !domain || domain.status === 'disabled';

  return (
    <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
      <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 0, lineHeight: 1.7 }}>
        {adminText(locale, 'customDomainNote')}
      </p>

      {!siteEnabled ? (
        <p style={{ fontSize: 13.5, color: '#475569' }}>
          {adminText(locale, 'customDomainSiteDisabledNote')}
        </p>
      ) : (
        <>
          {domain && kind && (
            <div style={{ marginBottom: 16 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 16, fontWeight: 800, wordBreak: 'break-all' }}>
                  {domain.hostname}
                </span>
                <span style={badgeStyle(kind)}>{statusText(locale, kind)}</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  style={smallButtonStyle}
                  disabled={busy}
                  onClick={() => void load()}
                >
                  {adminText(locale, 'customDomainReloadButton')}
                </button>
              </div>
              {domain.lastError && kind === 'error' && (
                <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 8 }}>
                  {domain.lastError}
                </p>
              )}
              {domain.dnsRecords.length > 0 && domain.status !== 'disabled' && (
                <div style={{ marginTop: 14 }}>
                  <h3 style={{ fontSize: 13.5, fontWeight: 800, margin: '0 0 4px' }}>
                    {adminText(locale, 'customDomainDnsTitle')}
                  </h3>
                  <p style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.7, marginTop: 0 }}>
                    {adminText(locale, 'customDomainDnsNote')}
                  </p>
                  {domain.dnsRecords.map((record, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        gap: 8,
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        padding: '8px 0',
                        borderTop: '1px solid #e2e8f0',
                        fontSize: 13,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '3px 9px',
                          borderRadius: 999,
                          backgroundColor:
                            record.requiredAction === 'REMOVE' ? '#fee2e2' : '#dcfce7',
                          color:
                            record.requiredAction === 'REMOVE' ? '#991b1b' : '#166534',
                        }}
                      >
                        {record.requiredAction === 'REMOVE'
                          ? adminText(locale, 'customDomainDnsRemove')
                          : adminText(locale, 'customDomainDnsAdd')}
                      </span>
                      <span style={{ fontWeight: 700 }}>{record.type}</span>
                      <span style={{ wordBreak: 'break-all' }}>{record.domainName}</span>
                      <code
                        style={{
                          flex: 1,
                          minWidth: 160,
                          wordBreak: 'break-all',
                          backgroundColor: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: 8,
                          padding: '6px 8px',
                        }}
                      >
                        {record.rdata}
                      </code>
                      <button
                        type="button"
                        style={smallButtonStyle}
                        onClick={() => void handleCopy(record.rdata, i)}
                      >
                        {copiedIndex === i
                          ? adminText(locale, 'customDomainCopied')
                          : adminText(locale, 'customDomainCopyButton')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {domain.status !== 'disabled' && (
                <div style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    style={dangerButtonStyle}
                    disabled={busy}
                    onClick={() => void handleRemove()}
                  >
                    {adminText(locale, 'customDomainRemoveButton')}
                  </button>
                </div>
              )}
            </div>
          )}

          {loaded && showForm && (
            <div>
              <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
                {adminText(locale, 'customDomainHostnameLabel')}
                <input
                  style={siteInputStyle}
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder={adminText(locale, 'customDomainHostnamePlaceholder')}
                  inputMode="url"
                />
              </label>
              <button
                type="button"
                onClick={() => void handleApply()}
                disabled={busy || hostname.trim() === ''}
                style={{ ...sitePrimaryButtonStyle, marginTop: 14 }}
              >
                {adminText(locale, 'customDomainApplyButton')}
              </button>
            </div>
          )}
        </>
      )}

      {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}
      {error && <p style={{ ...adminFeedbackStyle, color: '#b91c1c' }}>{error}</p>}
    </section>
  );
}
