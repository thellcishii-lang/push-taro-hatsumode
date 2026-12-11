// lib/ads-applications.test.ts
// 広告主応募: 入力検証、支払い要否の判定、申し込み受付（アカウント作成・
// メール・支払いリンク）、Stripe 支払い完了での有効化を検証する。
import { describe, expect, it, vi } from 'vitest';
import type { EventConfig } from './event';
import {
  adsApplicationPaymentRequired,
  buildAdsApplicationApplicantEmail,
  handleAdsApplicationStripePayment,
  submitAdsApplication,
  validateAdsApplicationInput,
  type AdsApplication,
  type AdsApplicationsDeps,
} from './ads-applications';

const INPUT = {
  companyName: '飯能銘菓処さくらや',
  contactName: '桜井 花',
  email: 'ad@example.com',
  phone: '042-970-0001',
  message: '広告を出したいです',
};

function fakeEvent(overrides: Partial<EventConfig> = {}): EventConfig {
  return {
    id: 'event-1',
    name: '飯能神社 初詣',
    ownerUid: 'owner-1',
    adsApplicationEnabled: true,
    adsPrice: 10000,
    ...overrides,
  } as EventConfig;
}

function fakeDeps(overrides: Partial<AdsApplicationsDeps> = {}) {
  const applications: AdsApplication[] = [];
  const sent: Array<{ to: string; subject: string; html: string }> = [];
  const deps: AdsApplicationsDeps = {
    loadEvent: vi.fn(async () => fakeEvent()),
    findOrganizer: vi.fn(async () => ({
      contractId: 'contract-1',
      billingOptionEnabled: true,
    })),
    stripeConfigured: vi.fn(async () => true),
    registerAdvertiser: vi.fn(async () => ({
      exhibitorId: 'exhibitor-1',
      accessCode: 'ABCD234567',
    })),
    createApplication: vi.fn(async (_eventId, fields) => {
      const id = `application-${applications.length + 1}`;
      applications.push({ id, ...fields });
      return id;
    }),
    updateApplication: vi.fn(async (_eventId, applicationId, fields) => {
      const target = applications.find((a) => a.id === applicationId);
      if (target) Object.assign(target, fields);
    }),
    listApplications: vi.fn(async () => [...applications]),
    startPayment: vi.fn(async () => 'https://checkout.stripe.com/pay/abc'),
    resolveOrganizerEmail: vi.fn(async () => 'organizer@example.com'),
    sendMail: vi.fn(async (args) => {
      sent.push(args);
      return { success: true };
    }),
    setLoginEnabled: vi.fn(async () => undefined),
    markAdPaid: vi.fn(async () => undefined),
    ...overrides,
  };
  return { deps, applications, sent };
}

describe('validateAdsApplicationInput', () => {
  it('必須項目がそろえば正規化して通る（メールは小文字化）', () => {
    const result = validateAdsApplicationInput({
      ...INPUT,
      email: ' AD@Example.COM ',
    });
    expect(result).toEqual({
      ok: true,
      input: { ...INPUT, email: 'ad@example.com' },
    });
  });

  it('電話・メッセージは省略できる', () => {
    const result = validateAdsApplicationInput({
      companyName: INPUT.companyName,
      contactName: INPUT.contactName,
      email: INPUT.email,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.phone).toBeNull();
      expect(result.input.message).toBeNull();
    }
  });

  it('会社名が無ければエラー', () => {
    const result = validateAdsApplicationInput({ ...INPUT, companyName: ' ' });
    expect(result.ok).toBe(false);
  });

  it('メール形式が不正ならエラー', () => {
    const result = validateAdsApplicationInput({ ...INPUT, email: 'nope' });
    expect(result.ok).toBe(false);
  });
});

describe('adsApplicationPaymentRequired', () => {
  it('Stripe 設定済み＋有料料金のときだけ支払いが要る', () => {
    expect(
      adsApplicationPaymentRequired({
        adsPrice: 10000,
        billingOptionEnabled: true,
        stripeConfigured: true,
      }),
    ).toBe(true);
    expect(
      adsApplicationPaymentRequired({
        adsPrice: 10000,
        billingOptionEnabled: true,
        stripeConfigured: false,
      }),
    ).toBe(false);
    expect(
      adsApplicationPaymentRequired({
        adsPrice: 10000,
        billingOptionEnabled: false,
        stripeConfigured: true,
      }),
    ).toBe(false);
    expect(
      adsApplicationPaymentRequired({
        adsPrice: 0,
        billingOptionEnabled: true,
        stripeConfigured: true,
      }),
    ).toBe(false);
    expect(
      adsApplicationPaymentRequired({
        adsPrice: null,
        billingOptionEnabled: true,
        stripeConfigured: true,
      }),
    ).toBe(false);
  });
});

describe('submitAdsApplication', () => {
  it('応募フォームがオフなら 404 で何も作らない', async () => {
    const { deps, applications } = fakeDeps({
      loadEvent: vi.fn(async () => fakeEvent({ adsApplicationEnabled: false })),
    });
    await expect(submitAdsApplication('event-1', INPUT, deps)).rejects.toMatchObject({
      status: 404,
    });
    expect(deps.registerAdvertiser).not.toHaveBeenCalled();
    expect(applications).toHaveLength(0);
  });

  it('Stripe あり＋有料: ログイン不可で登録し、支払いリンク付きメールを両方へ送る', async () => {
    const { deps, applications, sent } = fakeDeps();
    const result = await submitAdsApplication('event-1', INPUT, deps);
    expect(result.paymentRequired).toBe(true);
    expect(result.checkoutUrl).toBe('https://checkout.stripe.com/pay/abc');
    expect(deps.registerAdvertiser).toHaveBeenCalledWith(
      expect.objectContaining({ loginEnabled: false }),
    );
    expect(applications[0].status).toBe('awaiting_payment');
    expect(applications[0].amount).toBe(10000);
    expect(applications[0].checkoutUrl).toBe('https://checkout.stripe.com/pay/abc');
    const applicant = sent.find((m) => m.to === INPUT.email);
    expect(applicant?.html).toContain('ABCD234567');
    expect(applicant?.html).toContain('https://checkout.stripe.com/pay/abc');
    const organizer = sent.find((m) => m.to === 'organizer@example.com');
    expect(organizer?.subject).toContain('広告申し込みがありました');
  });

  it('Stripe なし: 申し込みだけでログイン可、支払いリンクなし', async () => {
    const { deps, applications, sent } = fakeDeps({
      stripeConfigured: vi.fn(async () => false),
    });
    const result = await submitAdsApplication('event-1', INPUT, deps);
    expect(result.paymentRequired).toBe(false);
    expect(deps.registerAdvertiser).toHaveBeenCalledWith(
      expect.objectContaining({ loginEnabled: true }),
    );
    expect(deps.startPayment).not.toHaveBeenCalled();
    expect(applications[0].status).toBe('active');
    const applicant = sent.find((m) => m.to === INPUT.email);
    expect(applicant?.html).toContain('ABCD234567');
    expect(applicant?.html).not.toContain('checkout.stripe.com');
  });
});

describe('handleAdsApplicationStripePayment', () => {
  const paidEvent = {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        payment_status: 'paid',
        metadata: { eventId: 'event-1', exhibitorId: 'exhibitor-1' },
      },
    },
  };

  it('支払い待ちの申し込みを有効化し、完了メールを両方へ送る', async () => {
    const { deps, applications, sent } = fakeDeps();
    await submitAdsApplication('event-1', INPUT, deps);
    sent.length = 0;
    const handled = await handleAdsApplicationStripePayment(paidEvent, deps);
    expect(handled).toBe(true);
    expect(applications[0].status).toBe('active');
    expect(applications[0].paidAt).not.toBeNull();
    expect(deps.setLoginEnabled).toHaveBeenCalledWith('event-1', 'exhibitor-1', true);
    expect(deps.markAdPaid).toHaveBeenCalledWith('event-1', 'exhibitor-1');
    expect(sent.map((m) => m.to).sort()).toEqual([
      INPUT.email,
      'organizer@example.com',
    ]);
    expect(sent[0].subject).toContain('お支払いが完了しました');
  });

  it('再送では二重に有効化・送信しない', async () => {
    const { deps, sent } = fakeDeps();
    await submitAdsApplication('event-1', INPUT, deps);
    await handleAdsApplicationStripePayment(paidEvent, deps);
    sent.length = 0;
    const handled = await handleAdsApplicationStripePayment(paidEvent, deps);
    expect(handled).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('未払いの Checkout 完了では有効化しない', async () => {
    const { deps, applications } = fakeDeps();
    await submitAdsApplication('event-1', INPUT, deps);
    const handled = await handleAdsApplicationStripePayment(
      {
        ...paidEvent,
        data: {
          object: {
            payment_status: 'unpaid',
            metadata: { eventId: 'event-1', exhibitorId: 'exhibitor-1' },
          },
        },
      },
      deps,
    );
    expect(handled).toBe(false);
    expect(applications[0].status).toBe('awaiting_payment');
  });
});

describe('buildAdsApplicationApplicantEmail', () => {
  it('支払いリンクが発行できなかった場合は主催者案内の文面になる', () => {
    const mail = buildAdsApplicationApplicantEmail({
      eventName: '飯能神社 初詣',
      eventId: 'event-1',
      companyName: INPUT.companyName,
      contactName: INPUT.contactName,
      email: INPUT.email,
      accessCode: 'ABCD234567',
      amount: 10000,
      checkoutUrl: null,
    });
    expect(mail.html).toContain('主催者からあらためてご案内します');
    expect(mail.html).toContain('ABCD234567');
  });
});
