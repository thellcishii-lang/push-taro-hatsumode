// lib/option-apply.test.ts
// オプション申込の純粋ヘルパー（決済URLの組み立て・種別判定・定数）を守る。
import { describe, expect, it } from 'vitest';
import {
  HATSUMODE_OPTION_AMOUNT_CHARGED,
  HATSUMODE_OPTION_PRICE,
  OPTION_INTENT_COLLECTIONS,
  buildOptionPaymentUrl,
  isOptionApplyKind,
} from './option-apply';

describe('buildOptionPaymentUrl', () => {
  it('集金は ?s={契約ID}&hatsumodeBillingOption={インテントID} を付ける（本家と同じ形）', () => {
    expect(
      buildOptionPaymentUrl('https://square.link/billing', 'contract-1', 'billing', 'intent-1'),
    ).toBe('https://square.link/billing?s=contract-1&hatsumodeBillingOption=intent-1');
  });

  it('広告は ?s={契約ID}&adsOption={インテントID} を付ける（本家と同じ形）', () => {
    expect(
      buildOptionPaymentUrl('https://square.link/ads', 'contract-1', 'ads', 'intent-2'),
    ).toBe('https://square.link/ads?s=contract-1&adsOption=intent-2');
  });

  it('リンクに既存のクエリがあれば & でつなぐ', () => {
    expect(
      buildOptionPaymentUrl('https://square.link/billing?x=1', 'c', 'billing', 'i'),
    ).toBe('https://square.link/billing?x=1&s=c&hatsumodeBillingOption=i');
  });
});

describe('isOptionApplyKind', () => {
  it('billing / ads のみ true', () => {
    expect(isOptionApplyKind('billing')).toBe(true);
    expect(isOptionApplyKind('ads')).toBe(true);
    expect(isOptionApplyKind('coupon')).toBe(false);
    expect(isOptionApplyKind(undefined)).toBe(false);
    expect(isOptionApplyKind(null)).toBe(false);
  });
});

describe('定数', () => {
  it('価格は税別 ¥15,800 / 税込 ¥17,380、コレクション名は本家と同じ', () => {
    expect(HATSUMODE_OPTION_PRICE).toBe(15800);
    expect(HATSUMODE_OPTION_AMOUNT_CHARGED).toBe(17380);
    expect(OPTION_INTENT_COLLECTIONS).toEqual({
      billing: 'hatsumode_billing_option_intents',
      ads: 'hatsumode_ads_option_intents',
    });
  });
});
