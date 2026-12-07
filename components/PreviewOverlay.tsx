'use client';

// components/PreviewOverlay.tsx
// プレビューの重ね表示（SiteViewer と同じ作法: 全画面・上部にタイトルと
// 閉じるボタン）。SiteViewer は URL を iframe で開くものだが、こちらは
// 手元のデータで描くプレビュー用で、上部に「一覧での見え方／ページでの
// 見え方」の切替タブを置けるようにしてある。
import { useEffect } from 'react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';

const ACCENT = '#B3352B';

export interface PreviewTab {
  id: string;
  label: string;
}

export default function PreviewOverlay({
  title,
  locale,
  tabs,
  activeTab,
  onTabChange,
  onClose,
  children,
}: {
  title: string;
  locale: Locale;
  tabs: PreviewTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // 開いている間は背面の画面をスクロールさせない（SiteViewer と同じ）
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
      aria-label={title}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#f8fafc',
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
          {title}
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
      {tabs.length > 1 && (
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: '10px 14px',
            backgroundColor: '#ffffff',
            borderBottom: '1px solid #e2e8f0',
            flexShrink: 0,
          }}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                style={{
                  flex: 1,
                  padding: '9px 10px',
                  fontSize: 13.5,
                  fontWeight: 700,
                  borderRadius: 999,
                  border: `1px solid ${active ? ACCENT : '#cbd5e1'}`,
                  backgroundColor: active ? ACCENT : '#ffffff',
                  color: active ? '#ffffff' : '#334155',
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
      <div style={{ flex: 1, overflowY: 'auto' }}>{children}</div>
    </div>
  );
}
