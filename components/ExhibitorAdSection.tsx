'use client';

// components/ExhibitorAdSection.tsx
// 広告の状態表示と、出店者の広告編集フォーム。
// 消込画面には直接置かず、編集パネル（ExhibitorProfileSection の
// 重ね表示）の中に出す（2026-12-07 に消込画面下部から移した）。
// 広告がオフのイベントでは何も出さない（GET の enabled で判定）。
// 作法は町おこしの広告と同じ pending/live 方式: 保存すると申請版に
// なり、主催者が承認するまで公開中の内容（広告・クーポンとも）は
// 変わらない。掲載中でも何度でも編集して再申請できる。
// 固定文は lib/ui-text.ts の REDEEM_TEXT（出店者の言語で出す）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { redeemText } from '@/lib/ui-text';
import { redeemPrimaryButtonShadow } from '@/components/redeem-button-styles';

interface AdCouponContent {
  title: string;
  description: string;
}

interface AdContent {
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  coupon: AdCouponContent | null;
}

interface ShopAdState {
  enabled: boolean;
  price: number | null;
  freeMode: boolean;
  status: string | null;
  paid: boolean;
  published: boolean;
  ad: {
    live: AdContent | null;
    pending: AdContent | null;
    pendingSubmittedAt: string | null;
    approvedAt: string | null;
    lastRejectedAt: string | null;
  };
}

const VIOLET = '#B3352B';

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 18,
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '12px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const badgeStyle = (bg: string): React.CSSProperties => ({
  backgroundColor: bg,
  color: '#ffffff',
  borderRadius: 6,
  padding: '3px 10px',
  fontWeight: 700,
  fontSize: 12,
});

function dateLabel(iso: string | null, locale: Locale): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ExhibitorAdSection({
  eventId,
  locale,
  callApi,
  kind,
}: {
  eventId: string;
  locale: Locale;
  callApi: (path: string, init?: RequestInit) => Promise<unknown>;
  kind: 'shop' | 'advertiser';
}) {
  const [state, setState] = useState<ShopAdState | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [couponEnabled, setCouponEnabled] = useState(false);
  const [couponTitle, setCouponTitle] = useState('');
  const [couponDescription, setCouponDescription] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const fillForm = useCallback((data: ShopAdState) => {
    // 編集の出発点は申請版（あれば）→ 掲載版 → 空。
    const source = data.ad.pending ?? data.ad.live;
    setTitle(source?.title ?? '');
    setText(source?.text ?? '');
    setImageUrl(source?.imageUrl ?? '');
    setLinkUrl(source?.linkUrl ?? '');
    setCouponEnabled(source?.coupon !== null && source?.coupon !== undefined);
    setCouponTitle(source?.coupon?.title ?? '');
    setCouponDescription(source?.coupon?.description ?? '');
  }, []);

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/shop-ad`,
      )) as ShopAdState;
      setState(data);
      fillForm(data);
    } catch {
      // 広告の状態が取れなくても消込画面は止めない（セクションを出さない）
      setState(null);
    }
  }, [callApi, eventId, fillForm]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!state || !state.enabled) return null;

  const handleSubmit = async () => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await callApi(`/api/events/${eventId}/shop-ad`, {
        method: 'PUT',
        body: JSON.stringify({
          title,
          text,
          imageUrl: imageUrl.trim() || null,
          linkUrl: linkUrl.trim() || null,
          coupon: couponEnabled
            ? { title: couponTitle, description: couponDescription }
            : null,
        }),
      });
      await load();
      setMessage(redeemText(locale, 'adSubmitted'));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : redeemText(locale, 'adSubmitFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const live = state.ad.live;
  const pending = state.ad.pending;

  return (
    <>
      <h2 style={{ fontSize: 18, fontWeight: 800, marginTop: 28 }}>
        {redeemText(locale, 'adSectionTitle')}
      </h2>
      <section style={{ ...cardStyle, padding: 16, marginTop: 12 }}>
        <p style={{ fontSize: 13, color: '#475569', margin: 0 }}>
          {redeemText(locale, 'adSectionNote')}
        </p>
        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            flexWrap: 'wrap',
            marginTop: 12,
          }}
        >
          {state.published ? (
            <span style={badgeStyle('#16a34a')}>
              {redeemText(locale, 'adPublishedLabel')}
            </span>
          ) : (
            <span style={badgeStyle('#64748b')}>
              {redeemText(locale, 'adNotPublishedLabel')}
            </span>
          )}
          {state.freeMode ? (
            <span style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>
              {redeemText(locale, 'adFreeNote')}
            </span>
          ) : state.price !== null ? (
            <>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>
                {redeemText(locale, 'adPriceNote', {
                  price: state.price.toLocaleString(),
                })}
              </span>
              {state.paid ? (
                <span style={badgeStyle('#16a34a')}>
                  {redeemText(locale, 'adPaidLabel')}
                </span>
              ) : (
                <span style={badgeStyle('#d97706')}>
                  {redeemText(locale, 'adUnpaidLabel')}
                </span>
              )}
            </>
          ) : null}
        </div>

        {live && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: 12,
              backgroundColor: '#f0fdf4',
              border: '1px solid #bbf7d0',
            }}
          >
            <p style={{ fontSize: 12.5, fontWeight: 700, color: '#15803d', margin: 0 }}>
              {redeemText(locale, 'adLiveTitle')}
            </p>
            <p style={{ fontSize: 15, fontWeight: 800, margin: '6px 0 0' }}>
              {live.title}
            </p>
            {live.text && (
              <p style={{ fontSize: 13.5, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
                {live.text}
              </p>
            )}
            {live.coupon && (
              <p style={{ fontSize: 13, fontWeight: 700, margin: '8px 0 0' }}>
                🎫 {live.coupon.title}
              </p>
            )}
          </div>
        )}

        {pending && (
          <div
            style={{
              marginTop: 12,
              padding: '12px 14px',
              borderRadius: 12,
              backgroundColor: '#fffbeb',
              border: '1px solid #fde68a',
            }}
          >
            <p style={{ fontSize: 12.5, fontWeight: 700, color: '#b45309', margin: 0 }}>
              {redeemText(locale, 'adPendingTitle')}
            </p>
            <p style={{ fontSize: 15, fontWeight: 800, margin: '6px 0 0' }}>
              {pending.title}
            </p>
          </div>
        )}

        {state.ad.lastRejectedAt && !pending && (
          <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 12 }}>
            {redeemText(locale, 'adRejectedNote', {
              date: dateLabel(state.ad.lastRejectedAt, locale),
            })}
          </p>
        )}

        {kind === 'advertiser' ? (
          <p
            style={{
              fontSize: 13.5,
              color: '#475569',
              lineHeight: 1.7,
              marginTop: 16,
              padding: '12px 14px',
              borderRadius: 12,
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
            }}
          >
            {redeemText(locale, 'adEditViaAiNote')}
          </p>
        ) : (
          <>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 16 }}>
          {redeemText(locale, 'adTitleLabel')}
          <input
            style={inputStyle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={40}
          />
        </label>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
          {redeemText(locale, 'adTextLabel')}
          <textarea
            style={{ ...inputStyle, minHeight: 84 }}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
          />
        </label>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
          {redeemText(locale, 'adImageUrlLabel')}
          <input
            style={inputStyle}
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…"
            inputMode="url"
          />
        </label>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
          {redeemText(locale, 'adLinkUrlLabel')}
          <input
            style={inputStyle}
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://…"
            inputMode="url"
          />
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 14,
            fontWeight: 700,
            marginTop: 16,
          }}
        >
          <input
            type="checkbox"
            checked={couponEnabled}
            onChange={(e) => setCouponEnabled(e.target.checked)}
          />
          {redeemText(locale, 'adCouponToggle')}
        </label>
        {couponEnabled && (
          <>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 10 }}>
              {redeemText(locale, 'adCouponTitleLabel')}
              <input
                style={inputStyle}
                value={couponTitle}
                onChange={(e) => setCouponTitle(e.target.value)}
                maxLength={60}
              />
            </label>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 12 }}>
              {redeemText(locale, 'adCouponDescLabel')}
              <textarea
                style={{ ...inputStyle, minHeight: 64 }}
                value={couponDescription}
                onChange={(e) => setCouponDescription(e.target.value)}
                maxLength={500}
              />
            </label>
          </>
        )}

        <button
          onClick={() => void handleSubmit()}
          disabled={busy || !title.trim()}
          style={{
            width: '100%',
            padding: '14px 20px',
            fontWeight: 700,
            fontSize: 16,
            backgroundColor: VIOLET,
            color: '#ffffff',
            border: 'none',
            borderRadius: 12,
            cursor: 'pointer',
            boxShadow: redeemPrimaryButtonShadow,
            marginTop: 18,
            opacity: busy || !title.trim() ? 0.6 : 1,
          }}
        >
          {redeemText(locale, 'adSubmitButton')}
        </button>
        {message && (
          <p style={{ fontSize: 13.5, color: '#15803d', fontWeight: 600, marginTop: 10 }}>
            {message}
          </p>
        )}
        {error && (
          <p style={{ fontSize: 13.5, color: '#b91c1c', fontWeight: 600, marginTop: 10 }}>
            {error}
          </p>
        )}
          </>
        )}
      </section>
    </>
  );
}
