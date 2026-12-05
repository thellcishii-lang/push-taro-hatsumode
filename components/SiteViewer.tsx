'use client';

// components/SiteViewer.tsx
// 特設サイトをアプリの中で開く全画面オーバーレイ。
// 別タブや画面遷移にせず、呼び出し元の画面の上に重ねて出すことで、
// 「閉じる」1タップで元の画面（状態・スクロール位置そのまま）に
// 戻れるようにする。閉じると iframe ごとアンマウントされる。
// 特設サイトは本家（push-taro.com）が配信し、本家側の
// frame-ancestors でこのアプリのオリジンからの埋め込みが
// 許可されている（管理画面のプレビューと同じ仕組み）。
// （PR #47 と同じ部品。マージ順で重なる場合はどちらか一方を残す。）
import { useEffect } from 'react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { specialSiteUrl } from '@/lib/site-viewer';

const ACCENT = '#B3352B';

interface SiteViewerProps {
  eventId: string;
  locale: Locale;
  onClose: () => void;
}

export function SiteViewer({ eventId, locale, onClose }: SiteViewerProps) {
  // 開いている間は背面の画面をスクロールさせない
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={uiText(locale, 'siteViewerTitle')}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#ffffff',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 14px',
          borderBottom: '1px solid #e2e8f0',
          backgroundColor: '#ffffff',
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
          {uiText(locale, 'siteViewerTitle')}
        </span>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: '7px 16px',
            fontSize: 13.5,
            fontWeight: 700,
            borderRadius: 999,
            border: `1px solid ${ACCENT}`,
            backgroundColor: '#ffffff',
            color: ACCENT,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          {uiText(locale, 'siteViewerClose')}
        </button>
      </div>
      <iframe
        src={specialSiteUrl(eventId)}
        title={uiText(locale, 'siteViewerTitle')}
        style={{
          flex: 1,
          width: '100%',
          border: 'none',
          display: 'block',
          backgroundColor: '#ffffff',
        }}
      />
    </div>
  );
}
