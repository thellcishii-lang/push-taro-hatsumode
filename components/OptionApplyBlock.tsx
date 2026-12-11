'use client';

// components/OptionApplyBlock.tsx
// 有料オプション（集金／広告）の未契約時の申込ブロック。
// 以前は参拝者画面設定の「オプション」欄に両方まとめて置いていたが、
// 「広告は広告のところ、課金は課金に」（2026-12-11）を受け、
// 広告オプションは広告管理、課金オプションは課金管理に置く。
// 申込の流れ自体は従来どおり: 確認画面で条件を示し、「申し込む」を
// 押したときだけ申込APIを呼んで決済URLを開く。確認画面を開いただけ・
// キャンセルした場合は申込インテントも受付メールも作られない。
import { useState } from 'react';
import type { User } from 'firebase/auth';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ButtonSpinner,
  adminButtonContentStyle,
  adminErrorTextStyle,
} from '@/components/AdminBrand';

/** 申込対象のオプション種別（サーバー側 lib/option-apply の OptionApplyKind と同じ値）。 */
export type OptionApplyKind = 'billing' | 'ads';

const VIOLET = '#B3352B';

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

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

export function OptionApplyBlock({
  eventId,
  kind,
  paymentLink,
  locale,
  user,
}: {
  eventId: string;
  kind: OptionApplyKind;
  /** 申込リンクの設定有無。null なら受付準備中（申込ボタンは出さない）。 */
  paymentLink: string | null;
  locale: Locale;
  user: User | null;
}) {
  const [applying, setApplying] = useState(false);
  /** 申込確認画面が開いているか。 */
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  /**
   * オプション申込: サーバー側で申込インテントの作成と申込受付メールの
   * 送信を行い、返ってきた決済URLを開く。
   * モバイルブラウザのポップアップブロック対策として、非同期処理の前に
   * クリックと同期して空タブを開いておき、決済URLが返ってきたらその
   * タブを遷移させる（失敗したらタブを閉じてエラーを出す）。
   */
  const handleApply = async () => {
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    setApplying(true);
    setErrorMessage('');
    try {
      if (!user) throw new Error(adminText(locale, 'loginRequired'));
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/events/${eventId}/options/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error ?? adminText(locale, 'optionApplyFailed'),
        );
      }
      const paymentUrl =
        typeof data.paymentUrl === 'string' ? data.paymentUrl : '';
      if (!paymentUrl) throw new Error(adminText(locale, 'optionApplyFailed'));
      if (win) {
        win.location.href = paymentUrl;
      } else {
        // 空タブが開けなかった（ブロックされた）場合は自タブで開く
        window.location.href = paymentUrl;
      }
    } catch (e) {
      if (win) win.close();
      setErrorMessage(
        e instanceof Error ? e.message : adminText(locale, 'optionApplyFailed'),
      );
    } finally {
      setApplying(false);
    }
  };

  const handleConfirm = () => {
    if (applying) return;
    setConfirmOpen(false);
    // 空タブを開く処理がクリックと同期するよう、ここから直接呼ぶ
    void handleApply();
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 800 }}>
          {adminText(
            locale,
            kind === 'billing' ? 'optionBillingTitle' : 'optionAdsTitle',
          )}
        </span>
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            padding: '2px 10px',
            borderRadius: 999,
            color: '#b45309',
            backgroundColor: '#fef3c7',
          }}
        >
          {adminText(locale, 'optionNotContractedBadge')}
        </span>
      </div>
      <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 6 }}>
        {adminText(
          locale,
          kind === 'billing' ? 'optionBillingPriceNote' : 'optionAdsPriceNote',
        )}
      </p>
      <div style={{ marginTop: 12 }}>
        {paymentLink ? (
          <button
            onClick={() => setConfirmOpen(true)}
            disabled={applying}
            style={primaryButtonStyle}
          >
            <span style={adminButtonContentStyle}>
              {applying && <ButtonSpinner />}
              {adminText(locale, 'optionApplyButton')}
            </span>
          </button>
        ) : (
          <button
            disabled
            style={{ ...primaryButtonStyle, opacity: 0.55, cursor: 'not-allowed' }}
          >
            {adminText(locale, 'optionNotAcceptingLabel')}
          </button>
        )}
        {errorMessage && <p style={adminErrorTextStyle}>{errorMessage}</p>}
      </div>

      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={adminText(locale, 'optionApplyConfirmTitle')}
          onClick={() => setConfirmOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            boxSizing: 'border-box',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ ...cardStyle, width: '100%', maxWidth: 440, padding: 24 }}
          >
            <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>
              {adminText(locale, 'optionApplyConfirmTitle')}
            </h2>
            <p style={{ fontSize: 15, fontWeight: 700, margin: '16px 0 0' }}>
              {adminText(
                locale,
                kind === 'billing' ? 'optionBillingTitle' : 'optionAdsTitle',
              )}
            </p>
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmPrice')}
            </p>
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmPeriod')}
            </p>
            {kind === 'ads' && (
              <p style={{ fontSize: 14, margin: '6px 0 0' }}>
                {adminText(locale, 'optionApplyConfirmAdsContinuation')}
              </p>
            )}
            <p style={{ fontSize: 14, margin: '6px 0 0' }}>
              {adminText(locale, 'optionApplyConfirmRefund')}
            </p>
            <p
              style={{
                fontSize: 13,
                color: '#64748b',
                lineHeight: 1.7,
                margin: '12px 0 0',
              }}
            >
              {adminText(locale, 'optionApplyConfirmNote')}
            </p>
            <p
              style={{
                fontSize: 13,
                color: '#64748b',
                lineHeight: 1.7,
                margin: '6px 0 0',
              }}
            >
              {adminText(locale, 'optionApplyConfirmAgreeNote')}
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 20,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmOpen(false)}
                style={{
                  padding: '12px 22px',
                  fontWeight: 700,
                  fontSize: 15,
                  backgroundColor: '#ffffff',
                  color: '#334155',
                  border: '1px solid #cbd5e1',
                  borderRadius: 12,
                  cursor: 'pointer',
                }}
              >
                {adminText(locale, 'optionApplyConfirmCancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={applying}
                style={primaryButtonStyle}
              >
                {adminText(locale, 'optionApplyButton')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
