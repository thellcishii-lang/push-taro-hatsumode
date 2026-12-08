// lib/option-links.test.ts
// オプション申込リンクの環境変数読み取りと、オプション状態の組み立てを検証する。
import { describe, expect, it } from 'vitest';
import {
  buildOrganizerOptionStatus,
  optionPaymentLinks,
} from './option-links';

describe('optionPaymentLinks', () => {
  it('両方設定されていればそのまま返す', () => {
    expect(
      optionPaymentLinks({
        HATSUMODE_BILLING_OPTION_PAYMENT_LINK: 'https://square.link/billing',
        HATSUMODE_ADS_OPTION_PAYMENT_LINK: 'https://square.link/ads',
      }),
    ).toEqual({
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    });
  });

  it('未設定・空文字・空白だけなら null', () => {
    expect(optionPaymentLinks({})).toEqual({
      billingPaymentLink: null,
      adsPaymentLink: null,
    });
    expect(
      optionPaymentLinks({
        HATSUMODE_BILLING_OPTION_PAYMENT_LINK: '',
        HATSUMODE_ADS_OPTION_PAYMENT_LINK: '   ',
      }),
    ).toEqual({ billingPaymentLink: null, adsPaymentLink: null });
  });

  it('前後の空白は取り除く', () => {
    expect(
      optionPaymentLinks({
        HATSUMODE_BILLING_OPTION_PAYMENT_LINK: '  https://square.link/b  ',
      }).billingPaymentLink,
    ).toBe('https://square.link/b');
  });
});

describe('buildOrganizerOptionStatus', () => {
  it('契約者レコードが無ければ両方未契約', () => {
    expect(buildOrganizerOptionStatus(null, {})).toEqual({
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: null,
      adsPaymentLink: null,
    });
  });

  it('契約フラグとリンクをそのまま反映する', () => {
    expect(
      buildOrganizerOptionStatus(
        { billingOptionEnabled: true, adsOptionEnabled: false },
        { HATSUMODE_ADS_OPTION_PAYMENT_LINK: 'https://square.link/ads' },
      ),
    ).toEqual({
      billingOptionEnabled: true,
      adsOptionEnabled: false,
      billingPaymentLink: null,
      adsPaymentLink: 'https://square.link/ads',
    });
  });
});
