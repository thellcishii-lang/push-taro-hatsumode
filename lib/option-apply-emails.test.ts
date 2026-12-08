// lib/option-apply-emails.test.ts
// オプション申込受付メールの文面（本家 lib/purchase-emails.ts と同じ）と、
// ベストエフォート送信（宛先は申込者本人のみ・型は初詣・失敗しても
// 例外を投げない）を守る。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
}));

vi.mock('./mailer', () => ({
  sendEmail: mocks.sendEmail,
}));

import {
  buildAdsOptionApplicationEmail,
  buildBillingOptionApplicationEmail,
  sendAdsOptionApplicationEmail,
  sendBillingOptionApplicationEmail,
} from './option-apply-emails';

const INPUT = {
  organizerName: 'テスト神社',
  priceExcl: 15800,
  amountCharged: 17380,
  paymentUrl: 'https://square.link/pay?s=contract-1&hatsumodeBillingOption=intent-1',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendEmail.mockResolvedValue({ success: true });
});

describe('申込受付メールの文面', () => {
  it('集金: 件名・金額・決済ボタン（オレンジ）・決済リンクが本家と同じ形で入る', () => {
    const mail = buildBillingOptionApplicationEmail(INPUT);
    expect(mail.subject).toBe('課金オプションのお申し込みを受け付けました');
    expect(mail.html).toContain('テスト神社 様');
    expect(mail.html).toContain('課金オプション（出店者課金）のお申し込みを受け付けました');
    expect(mail.html).toContain('¥15,800（税別）');
    expect(mail.html).toContain('¥17,380（税込）');
    expect(mail.html).toContain(`href="${INPUT.paymentUrl}"`);
    expect(mail.html).toContain('background:#ff4500');
    expect(mail.html).toContain('決済画面へ進む');
  });

  it('広告: 件名・金額・決済リンクと「1月31日まで」の注記が入る', () => {
    const mail = buildAdsOptionApplicationEmail({
      ...INPUT,
      paymentUrl: 'https://square.link/pay?s=contract-1&adsOption=intent-2',
    });
    expect(mail.subject).toBe('広告オプションのお申し込みを受け付けました');
    expect(mail.html).toContain('広告オプションのお申し込みを受け付けました');
    expect(mail.html).toContain('¥15,800（税別）');
    expect(mail.html).toContain('¥17,380（税込）');
    expect(mail.html).toContain('href="https://square.link/pay?s=contract-1&adsOption=intent-2"');
    expect(mail.html).toContain('今シーズン中（1月31日まで）');
  });
});

describe('送信（ベストエフォート）', () => {
  it('申込者本人のアドレスへ、初詣の型で送る', async () => {
    const ok = await sendBillingOptionApplicationEmail('owner@example.com', INPUT);
    expect(ok).toBe(true);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const arg = mocks.sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('owner@example.com');
    expect(arg.template).toBe('hatsumode');
    expect(arg.subject).toBe('課金オプションのお申し込みを受け付けました');
  });

  it('広告も申込者本人へ初詣の型で送る', async () => {
    const ok = await sendAdsOptionApplicationEmail('owner@example.com', INPUT);
    expect(ok).toBe(true);
    const arg = mocks.sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('owner@example.com');
    expect(arg.template).toBe('hatsumode');
    expect(arg.subject).toBe('広告オプションのお申し込みを受け付けました');
  });

  it('宛先が空なら送らず false を返す', async () => {
    const ok = await sendBillingOptionApplicationEmail('', INPUT);
    expect(ok).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('送信が失敗しても例外を投げず false を返す', async () => {
    mocks.sendEmail.mockResolvedValue({ success: false, error: 'smtp down' });
    await expect(
      sendBillingOptionApplicationEmail('owner@example.com', INPUT),
    ).resolves.toBe(false);
    mocks.sendEmail.mockRejectedValue(new Error('boom'));
    await expect(
      sendAdsOptionApplicationEmail('owner@example.com', INPUT),
    ).resolves.toBe(false);
  });
});
