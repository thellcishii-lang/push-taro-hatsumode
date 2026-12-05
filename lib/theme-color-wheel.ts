// lib/theme-color-wheel.ts
// テーマカラーのホイール（色相環）で使う色変換と角度計算。
// ホイールは「色相だけを回す」道具で、彩度・明度は今の色から引き継ぐ
// （1色からサイト全体の配色が組み直る、というカラーリングの考え方）。

export interface Hsv {
  /** 色相 0..360 */
  h: number;
  /** 彩度 0..1 */
  s: number;
  /** 明度 0..1 */
  v: number;
}

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** '#RRGGBB' → HSV。不正な形式は null。 */
export function hexToHsv(hex: string): Hsv | null {
  if (!HEX_PATTERN.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 0xff) / 255;
  const g = ((n >> 8) & 0xff) / 255;
  const b = (n & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** HSV → '#rrggbb'（小文字）。範囲外の入力は丸める。 */
export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rgb: [number, number, number];
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const part = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${part(rgb[0])}${part(rgb[1])}${part(rgb[2])}`;
}

/**
 * ホイール中心からの相対座標 → 色相（0..360）。
 * 真上が 0、時計回りに増える（conic-gradient の並びと一致させる）。
 */
export function hueFromPoint(dx: number, dy: number): number {
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}
