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
  buildOptionApplicationOperatorEmail,
  buildOptionPaymentCompletedEmail,
  buildOptionPaymentCompletedOperatorEmail,
  sendAdsOptionApplicationEmail,
  sendBillingOptionApplicationEmail,
  sendOptionApplicationOperatorEmail,
  sendOptionPaymentCompletedEmail,
  sendOptionPaymentCompletedOperatorEmail,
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

describe('運営宛ての申込通知メール', () => {
  const OPERATOR_INPUT = {
    kind: 'ads' as const,
    eventName: 'テスト神社 初詣',
    eventId: 'event-1',
    contractId: 'contract-1',
    organizerName: 'テスト神社',
    organizerEmail: 'owner@example.com',
    amountCharged: 17380,
    intentId: 'intent-1',
  };

  it('件名・イベント・契約者・金額・申込IDが入る', () => {
    const mail = buildOptionApplicationOperatorEmail(OPERATOR_INPUT);
    expect(mail.subject).toBe('【初詣】広告オプションの申し込みがありました');
    expect(mail.html).toContain('テスト神社 初詣（event-1）');
    expect(mail.html).toContain('owner@example.com');
    expect(mail.html).toContain('contract-1');
    expect(mail.html).toContain('¥17,380（税込）');
    expect(mail.html).toContain('intent-1');
    expect(mail.html).toContain('決済はまだ完了していません');
  });

  it('運営アドレスへ、型なしで送る', async () => {
    const ok = await sendOptionApplicationOperatorEmail(OPERATOR_INPUT);
    expect(ok).toBe(true);
    const arg = mocks.sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('info@push-taro.com');
    expect(arg.template).toBeUndefined();
  });
});

describe('決済完了メール（契約者・運営）', () => {
  it('契約者宛て: 件名・金額・有効化の知らせが入り、初詣の型で送る', async () => {
    const mail = buildOptionPaymentCompletedEmail({
      kind: 'billing',
      organizerName: 'テスト神社',
      amountCharged: 17380,
    });
    expect(mail.subject).toBe('課金オプション（出店者課金）の決済が完了しました');
    expect(mail.html).toContain('テスト神社 様');
    expect(mail.html).toContain('¥17,380（税込）');
    expect(mail.html).toContain('オプションが有効になりました');

    const ok = await sendOptionPaymentCompletedEmail('owner@example.com', {
      kind: 'billing',
      organizerName: 'テスト神社',
      amountCharged: 17380,
    });
    expect(ok).toBe(true);
    const arg = mocks.sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('owner@example.com');
    expect(arg.template).toBe('hatsumode');
  });

  it('運営宛て: 契約者・契約ID・金額が入り、運営アドレスへ型なしで送る', async () => {
    const input = {
      kind: 'ads' as const,
      contractId: 'contract-1',
      organizerName: 'テスト神社',
      organizerEmail: 'owner@example.com',
      amountCharged: 17380,
    };
    const mail = buildOptionPaymentCompletedOperatorEmail(input);
    expect(mail.subject).toBe('【初詣】広告オプションの決済が完了しました');
    expect(mail.html).toContain('owner@example.com');
    expect(mail.html).toContain('contract-1');
    expect(mail.html).toContain('¥17,380（税込）');

    const ok = await sendOptionPaymentCompletedOperatorEmail(input);
    expect(ok).toBe(true);
    const arg = mocks.sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('info@push-taro.com');
    expect(arg.template).toBeUndefined();
  });
});
