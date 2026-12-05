import { describe, expect, it } from 'vitest';
import { hexToHsv, hsvToHex, hueFromPoint } from './theme-color-wheel';

describe('hexToHsv / hsvToHex', () => {
  it('原色を往復できる', () => {
    expect(hsvToHex(0, 1, 1)).toBe('#ff0000');
    expect(hsvToHex(120, 1, 1)).toBe('#00ff00');
    expect(hsvToHex(240, 1, 1)).toBe('#0000ff');
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('焙煎ブラウン #8a5a2b の色相を保ったまま回せる', () => {
    const hsv = hexToHsv('#8a5a2b');
    expect(hsv).not.toBeNull();
    // 往復でほぼ同じ色に戻る
    expect(hsvToHex(hsv!.h, hsv!.s, hsv!.v)).toBe('#8a5a2b');
    // 色相だけを 120 度ずらすと、彩度・明度は同じで色味だけが変わる
    const shifted = hexToHsv(hsvToHex(hsv!.h + 120, hsv!.s, hsv!.v));
    expect(shifted!.s).toBeCloseTo(hsv!.s, 2);
    expect(shifted!.v).toBeCloseTo(hsv!.v, 2);
  });
  it('不正な形式は null', () => {
    expect(hexToHsv('red')).toBeNull();
    expect(hexToHsv('#12345')).toBeNull();
  });
  it('範囲外の HSV は丸める', () => {
    expect(hsvToHex(360, 1, 1)).toBe('#ff0000');
    expect(hsvToHex(-120, 1, 1)).toBe('#0000ff');
    expect(hsvToHex(0, 2, 1)).toBe('#ff0000');
  });
});

describe('hueFromPoint', () => {
  it('真上が 0、時計回りに増える', () => {
    expect(hueFromPoint(0, -1)).toBeCloseTo(0);
    expect(hueFromPoint(1, 0)).toBeCloseTo(90);
    expect(hueFromPoint(0, 1)).toBeCloseTo(180);
    expect(hueFromPoint(-1, 0)).toBeCloseTo(270);
  });
});
