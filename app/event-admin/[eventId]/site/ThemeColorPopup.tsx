'use client';

// app/event-admin/[eventId]/site/ThemeColorPopup.tsx
// テーマカラーの操作一式を、プレビューの上に重ねて出す浮動パネル。
// ヘッダーを掴むとプレビュー欄の中でドラッグして動かせる
// （マウス・タッチ両対応、パネルが欄の外にはみ出さないよう制限）。
// パネルの高さはプレビュー欄の中に収まるよう制限し（maxHeight）、
// はみ出す分はパネル内側をスクロールさせる。欄の外にはみ出して
// 下のセクションを覆ったり、スクロール操作を奪ったりしないため。
// 色を変えると親（サイト編集画面）の state が変わり、プレビューへ
// postMessage で送られてその場で配色が組み直る。保存は従来どおり
// 画面下部の保存ボタン（siteSettings の themeColor = 16進1値）。
// 開閉と位置はこの部品内の state だけに持ち、保存はしない。
import { useRef, useState } from 'react';
import type { RefObject } from 'react';
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { ThemeColorWheel } from './ThemeColorWheel';
import { siteInputStyle, siteLabelStyle } from './site-admin-common';

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

/**
 * テーマカラーのプリセット（神社・お寺のページに合う色味）。
 * 先頭の朱がサイト既定色（初詣の赤）。表示ラベルは16進コードを使う。
 */
const SITE_THEME_COLOR_PRESETS = [
  '#d93a2b', // 朱（サイト既定）
  '#2f4a67', // 藍
  '#24365e', // 紺
  '#2e5d43', // 深緑
  '#6f7d3c', // 抹茶
  '#d9a62e', // からし
  '#83406a', // 梅紫
  '#3a3a3a', // 炭
] as const;

/**
 * ホイール横の名前付きプリセット（サイトビルダーのカラーパレットに
 * 合わせた色味）。ホイールで回す前の当たりを付けるための色。
 */
const SITE_THEME_COLOR_NAMED_PRESETS = [
  { key: 'siteThemeColorPresetBrown', hex: '#8a5a2b' },
  { key: 'siteThemeColorPresetGreen', hex: '#5f7a38' },
  { key: 'siteThemeColorPresetNavy', hex: '#1f3a5f' },
  { key: 'siteThemeColorPresetWine', hex: '#7a2233' },
  { key: 'siteThemeColorPresetLavender', hex: '#8a7fc4' },
] as const;

const PANEL_WIDTH = 344;

export function ThemeColorPopup({
  locale,
  color,
  savedColor,
  hexValue,
  onHexChange,
  onApply,
  onClose,
  boundsRef,
}: {
  locale: Locale;
  /** 現在のテーマカラー（未設定は null） */
  color: string | null;
  /** 最後に読み込み／保存したテーマカラー（「元の色に戻す」の戻し先） */
  savedColor: string | null;
  /** 16進入力欄の表示値（入力途中の文字列もそのまま保持する） */
  hexValue: string;
  onHexChange: (raw: string) => void;
  onApply: (value: string | null) => void;
  onClose: () => void;
  /** ドラッグの可動範囲になる要素（プレビュー欄） */
  boundsRef: RefObject<HTMLElement | null>;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** パネルの左上位置（プレビュー欄の内側基準）。null = 既定位置（右上）。 */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  /** ドラッグ中の掴み位置とポインタのずれ。 */
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  const clampPos = (x: number, y: number) => {
    const bounds = boundsRef.current;
    const panel = panelRef.current;
    if (!bounds || !panel) return { x: Math.max(0, x), y: Math.max(0, y) };
    const maxX = Math.max(0, bounds.clientWidth - panel.offsetWidth);
    const maxY = Math.max(0, bounds.clientHeight - panel.offsetHeight);
    return {
      x: Math.min(Math.max(0, x), maxX),
      y: Math.min(Math.max(0, y), maxY),
    };
  };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    // 閉じるボタンなど、ヘッダー内のボタン操作ではドラッグを始めない。
    if ((e.target as HTMLElement).closest('button')) return;
    const panel = panelRef.current;
    const bounds = boundsRef.current;
    if (!panel || !bounds) return;
    const panelRect = panel.getBoundingClientRect();
    const boundsRect = bounds.getBoundingClientRect();
    dragRef.current = {
      dx: e.clientX - panelRect.left,
      dy: e.clientY - panelRect.top,
    };
    // 既定位置（右上）からでも、掴んだ瞬間の見た目の位置を引き継ぐ。
    setPos(
      clampPos(
        panelRect.left - boundsRect.left,
        panelRect.top - boundsRect.top,
      ),
    );
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    const bounds = boundsRef.current;
    if (!drag || !bounds) return;
    const boundsRect = bounds.getBoundingClientRect();
    setPos(
      clampPos(
        e.clientX - boundsRect.left - drag.dx,
        e.clientY - boundsRect.top - drag.dy,
      ),
    );
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={adminText(locale, 'siteThemeColorLabel')}
      style={{
        position: 'absolute',
        ...(pos ? { left: pos.x, top: pos.y } : { top: 12, right: 12 }),
        width: PANEL_WIDTH,
        maxWidth: 'calc(100% - 16px)',
        maxHeight: 'calc(100% - 24px)',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: 16,
        boxShadow: '0 12px 32px rgba(15, 23, 42, 0.28)',
        zIndex: 40,
        overflow: 'hidden',
      }}
    >
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          display: 'flex',
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '9px 10px 9px 14px',
          backgroundColor: '#f8fafc',
          borderBottom: '1px solid #e2e8f0',
          cursor: 'move',
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
          {adminText(locale, 'siteThemeColorLabel')}
        </span>
        <button
          type="button"
          aria-label={adminText(locale, 'siteThemeColorPopupClose')}
          onClick={onClose}
          style={{
            ...smallButtonStyle,
            padding: '4px 10px',
            fontSize: 14,
            lineHeight: 1.4,
          }}
        >
          ×
        </button>
      </div>

      <div
        style={{
          padding: '14px 16px 16px',
          overflowY: 'auto',
          flex: '1 1 auto',
          minHeight: 0,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <ThemeColorWheel color={color} locale={locale} onPick={onApply} />
        </div>
        <p style={{ fontSize: 13, color: '#475569', marginTop: 12 }}>
          {adminText(locale, 'siteThemeColorWheelNote')}
        </p>
        <div
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 10,
          }}
        >
          {SITE_THEME_COLOR_NAMED_PRESETS.map((preset) => (
            <button
              key={preset.hex}
              type="button"
              onClick={() => onApply(preset.hex)}
              style={{
                ...smallButtonStyle,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  backgroundColor: preset.hex,
                  border: '1px solid rgba(15, 23, 42, 0.25)',
                }}
              />
              {adminText(locale, preset.key)}
            </button>
          ))}
        </div>
        {color !== savedColor && (
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              style={smallButtonStyle}
              onClick={() => onApply(savedColor)}
            >
              {adminText(locale, 'siteThemeColorRestoreButton')}
            </button>
          </div>
        )}
        <div
          style={{
            display: 'flex',
            gap: 10,
            flexWrap: 'wrap',
            marginTop: 16,
          }}
        >
          {SITE_THEME_COLOR_PRESETS.map((preset) => {
            const selected = color === preset;
            return (
              <button
                key={preset}
                type="button"
                title={preset}
                aria-pressed={selected}
                onClick={() => onApply(preset)}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  backgroundColor: preset,
                  border: selected
                    ? '3px solid #0f172a'
                    : '1px solid rgba(15, 23, 42, 0.25)',
                  boxShadow: selected ? '0 0 0 2px #ffffff inset' : undefined,
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            );
          })}
        </div>
        <div
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'flex-end',
            flexWrap: 'wrap',
            marginTop: 16,
          }}
        >
          <label style={{ ...siteLabelStyle, marginBottom: 0 }}>
            #RRGGBB
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                style={{ ...siteInputStyle, width: 150 }}
                value={hexValue}
                placeholder="#d93a2b"
                onChange={(e) => onHexChange(e.target.value)}
              />
              <input
                type="color"
                value={color ?? '#d93a2b'}
                onChange={(e) => onApply(e.target.value)}
                style={{
                  width: 48,
                  height: 44,
                  padding: 2,
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  backgroundColor: '#ffffff',
                  cursor: 'pointer',
                }}
              />
            </span>
          </label>
          {color && (
            <button
              type="button"
              style={smallButtonStyle}
              onClick={() => onApply(null)}
            >
              {adminText(locale, 'siteThemeColorResetButton')}
            </button>
          )}
        </div>
        <p style={{ fontSize: 13, color: '#475569', marginTop: 12 }}>
          {color ?? adminText(locale, 'siteThemeColorUnset')}
        </p>
      </div>
    </div>
  );
}
