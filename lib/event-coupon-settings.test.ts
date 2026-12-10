// lib/event-coupon-settings.test.ts
// クーポン設定（全体オンオフ・投稿方式）の読み取り（防御的）と
// 書き込み（検証・正規化）を検証する。純粋関数のみのテスト。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COUPON_SETTINGS,
  normalizeCouponSettings,
  parseCouponSettings,
} from './event';

describe('parseCouponSettings（読み取り・防御的）', () => {
  it('項目が無い旧イベントは既定（有効・そのまま公開）に倒す', () => {
    expect(parseCouponSettings(undefined)).toEqual(DEFAULT_COUPON_SETTINGS);
    expect(parseCouponSettings(null)).toEqual(DEFAULT_COUPON_SETTINGS);
    expect(parseCouponSettings('immediate')).toEqual(DEFAULT_COUPON_SETTINGS);
  });

  it('保存済みの値をそのまま読む', () => {
    expect(parseCouponSettings({ enabled: false, mode: 'paid' })).toEqual({
      enabled: false,
      mode: 'paid',
    });
    expect(parseCouponSettings({ enabled: true, mode: 'approval' })).toEqual({
      enabled: true,
      mode: 'approval',
    });
  });

  it('enabled は明示的な false のときだけオフとして読む', () => {
    expect(parseCouponSettings({ enabled: 'no', mode: 'approval' })).toEqual({
      enabled: true,
      mode: 'approval',
    });
  });

  it('不正な mode は既定（immediate）に倒す', () => {
    expect(parseCouponSettings({ enabled: false, mode: 'secret' })).toEqual({
      enabled: false,
      mode: 'immediate',
    });
    expect(parseCouponSettings({})).toEqual(DEFAULT_COUPON_SETTINGS);
  });
});

describe('normalizeCouponSettings（書き込み・検証）', () => {
  it('未指定は既定値を返す', () => {
    expect(normalizeCouponSettings(undefined)).toEqual(DEFAULT_COUPON_SETTINGS);
    expect(normalizeCouponSettings(null)).toEqual(DEFAULT_COUPON_SETTINGS);
    expect(normalizeCouponSettings({})).toEqual(DEFAULT_COUPON_SETTINGS);
  });

  it('3方式すべてを受け付ける', () => {
    expect(normalizeCouponSettings({ enabled: true, mode: 'immediate' })).toEqual({
      enabled: true,
      mode: 'immediate',
    });
    expect(normalizeCouponSettings({ enabled: false, mode: 'approval' })).toEqual({
      enabled: false,
      mode: 'approval',
    });
    expect(normalizeCouponSettings({ enabled: true, mode: 'paid' })).toEqual({
      enabled: true,
      mode: 'paid',
    });
  });

  it('片方だけの指定はもう片方を既定で補う', () => {
    expect(normalizeCouponSettings({ mode: 'paid' })).toEqual({
      enabled: true,
      mode: 'paid',
    });
    expect(normalizeCouponSettings({ enabled: false })).toEqual({
      enabled: false,
      mode: 'immediate',
    });
  });

  it('不正な形式は弾く', () => {
    expect(() => normalizeCouponSettings('paid')).toThrow(
      'クーポン設定の形式が不正です',
    );
    expect(() => normalizeCouponSettings({ enabled: 'yes' })).toThrow(
      'クーポン設定の形式が不正です',
    );
    expect(() => normalizeCouponSettings({ mode: 'secret' })).toThrow(
      'クーポンの投稿方式が不正です',
    );
  });
});
