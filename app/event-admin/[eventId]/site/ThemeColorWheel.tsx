'use client';

// app/event-admin/[eventId]/site/ThemeColorWheel.tsx
// テーマカラーの丸いホイール（色相環）。
// ドラッグ／タップで色相だけを回し、彩度・明度は今の色から引き継ぐ。
// 選んだ色はそのまま親（サイト編集画面）に渡り、プレビューへ
// postMessage で送られてサイト全体の配色がその場で組み直る。
// 左右キーでも少しずつ動かせる。
import { useEffect, useRef } from 'react';
import { adminText } from '@/lib/ui-text';
import type { Locale } from '@/lib/i18n';
import { hexToHsv, hsvToHex, hueFromPoint } from '@/lib/theme-color-wheel';

/** テーマカラー未設定のときに基準にするサイト既定色（初詣の赤）。 */
const FALLBACK_COLOR = '#d93a2b';

const WHEEL_SIZE = 176;
const WHEEL_RADIUS = WHEEL_SIZE / 2;

export function ThemeColorWheel({
  color,
  locale,
  onPick,
}: {
  /** 現在のテーマカラー（未設定は null） */
  color: string | null;
  locale: Locale;
  onPick: (hex: string) => void;
}) {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  // 彩度・明度は「今の色」から引き継ぐ。ドラッグ中は親の state 更新を
  // 経由すると往復誤差が出るため、基準 HSV は ref に保持する。
  const baseHsvRef = useRef(hexToHsv(color ?? FALLBACK_COLOR));
  useEffect(() => {
    baseHsvRef.current = hexToHsv(color ?? FALLBACK_COLOR);
  }, [color]);

  const current = color ?? FALLBACK_COLOR;
  const hsv = hexToHsv(current) ?? { h: 0, s: 0, v: 0 };
  const markerAngle = (hsv.h * Math.PI) / 180;
  const markerX = WHEEL_RADIUS + Math.sin(markerAngle) * (WHEEL_RADIUS - 14);
  const markerY = WHEEL_RADIUS - Math.cos(markerAngle) * (WHEEL_RADIUS - 14);

  const pickAt = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    const base = baseHsvRef.current;
    if (!el || !base) return;
    const rect = el.getBoundingClientRect();
    const hue = hueFromPoint(
      clientX - (rect.left + rect.width / 2),
      clientY - (rect.top + rect.height / 2),
    );
    const hex = hsvToHex(hue, base.s, base.v);
    baseHsvRef.current = { h: hue, s: base.s, v: base.v };
    onPick(hex);
  };

  return (
    <div
      ref={wheelRef}
      role="slider"
      aria-label={adminText(locale, 'siteThemeColorWheelLabel')}
      aria-valuetext={current}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const base = baseHsvRef.current;
        if (!base) return;
        const hue = base.h + (e.key === 'ArrowRight' ? 3 : -3);
        baseHsvRef.current = { ...base, h: ((hue % 360) + 360) % 360 };
        onPick(hsvToHex(hue, base.s, base.v));
      }}
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        pickAt(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) pickAt(e.clientX, e.clientY);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      style={{
        position: 'relative',
        width: WHEEL_SIZE,
        height: WHEEL_SIZE,
        borderRadius: '50%',
        background:
          'conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)',
        cursor: 'pointer',
        touchAction: 'none',
        flexShrink: 0,
        boxShadow: '0 1px 4px rgba(15, 23, 42, 0.25)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: markerX - 11,
          top: markerY - 11,
          width: 22,
          height: 22,
          borderRadius: '50%',
          backgroundColor: current,
          border: '3px solid #ffffff',
          boxShadow: '0 1px 4px rgba(15, 23, 42, 0.45)',
          pointerEvents: 'none',
        }}
      />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: WHEEL_RADIUS - 52,
          top: WHEEL_RADIUS - 52,
          width: 104,
          height: 104,
          borderRadius: '50%',
          backgroundColor: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          pointerEvents: 'none',
          boxShadow: '0 0 0 1px rgba(15, 23, 42, 0.08) inset',
        }}
      >
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: '50%',
            backgroundColor: current,
            border: '1px solid rgba(15, 23, 42, 0.2)',
          }}
        />
        <span
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: '#334155',
            fontFamily: 'monospace',
          }}
        >
          {current.toUpperCase()}
        </span>
      </span>
    </div>
  );
}
