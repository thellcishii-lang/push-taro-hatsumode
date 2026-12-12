// lib/advertiser-payment-link.test.ts
// 広告料金の支払いリンク発行（発行可否・発行・再発行）と、Webhook の
// 支払い完了で入金確認になる突合を検証する。Stripe はモック。
import { describe, expect, it, vi } from 'vitest';
import type { EventConfig } from './event';
import type { AdPlacement } from './event-ads';
import type { StripeWebhookEventLike } from './event-billing';
import {
  advertiserPaymentLinkAvailability,
  handleAdvertiserPaymentLinkStripePayment,
  issueAdvertiserPaymentLink,
  type AdvertiserPaymentLinkDeps,
} from './advertiser-payment-link';

function fakeEvent(overrides: Partial<EventConfig> = {}): EventConfig {
  return {
    id: 'event-1',
    name: '飯能神社 初詣',
    ownerUid: 'owner-1',
    adsPrice: 82,
    ...overrides,
  } as EventConfig;
}

function fakePlacement(overrides: Partial<AdPlacement> = {}): AdPlacement {
  return {
    exhibitorId: 'exhibitor-1',
    status: 'unpaid',
    monthlyAmount: 0,
    paidAt: null,
    paidNote: null,
    paymentSource: null,
    checkoutUrl: null,
    checkoutSessionId: null,
    checkoutIssuedAt: null,
    updatedAt: '2026-12-12T00:00:00.000Z',
    ...overrides,
  };
}

function fakeDeps(overrides: Partial<AdvertiserPaymentLinkDeps> = {}) {
  let placement: AdPlacement | null = fakePlacement();
  const deps: AdvertiserPaymentLinkDeps = {
    loadEvent: vi.fn(async () => fakeEvent()),
    findOrganizer: vi.fn(async () => ({
      contractId: 'contract-1',
      billingOptionEnabled: true,
    })),
    stripeConfigured: vi.fn(async () => true),
    exhibitorName: vi.fn(async () => 'amazing.'),
    getPlacement: vi.fn(async () => placement),
    startPayment: vi.fn(async () => ({
      ok: true as const,
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
      checkoutSessionId: 'cs_1',
    })),
    recordLink: vi.fn(async (_eventId, _exhibitorId, link) => {
      placement = fakePlacement({
        checkoutUrl: link.checkoutUrl,
        checkoutSessionId: link.checkoutSessionId,
        checkoutIssuedAt: '2026-12-12T09:00:00.000Z',
      });
      return placement;
    }),
    markAdPaid: vi.fn(async () => {
      placement = fakePlacement({
        status: 'active',
        monthlyAmount: 82,
        paidAt: '2026-12-12T10:00:00.000Z',
        paymentSource: 'stripe',
      });
    }),
    ...overrides,
  };
  return { deps, getPlacement: () => placement };
}

function paidEvent(
  overrides: Record<string, unknown> = {},
): StripeWebhookEventLike {
  return {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_1',
        payment_status: 'paid',
        metadata: { eventId: 'event-1', exhibitorId: 'exhibitor-1' },
        ...overrides,
      },
    },
  };
}

describe('advertiserPaymentLinkAvailability', () => {
  it('料金・課金オプション・Stripeがそろえば発行できる', () => {
    expect(
      advertiserPaymentLinkAvailability({
        adsPrice: 82,
        billingOptionEnabled: true,
        stripeConfigured: true,
      }),
    ).toEqual({ available: true, reason: null });
  });

  it('料金未設定・0円・オプション未契約・Stripe未設定の順に理由を返す', () => {
    expect(
      advertiserPaymentLinkAvailability({
        adsPrice: null,
        billingOptionEnabled: false,
        stripeConfigured: false,
      }).reason,
    ).toBe('price-unset');
    expect(
      advertiserPaymentLinkAvailability({
        adsPrice: 0,
        billingOptionEnabled: false,
        stripeConfigured: false,
      }).reason,
    ).toBe('free');
    expect(
      advertiserPaymentLinkAvailability({
        adsPrice: 82,
        billingOptionEnabled: false,
        stripeConfigured: false,
      }).reason,
    ).toBe('billing-option-off');
    expect(
      advertiserPaymentLinkAvailability({
        adsPrice: 82,
        billingOptionEnabled: true,
        stripeConfigured: false,
      }).reason,
    ).toBe('stripe-not-configured');
  });
});

describe('issueAdvertiserPaymentLink', () => {
  it('未入金の広告主にリンクを発行し、入金記録に残す', async () => {
    const { deps } = fakeDeps();
    const result = await issueAdvertiserPaymentLink(
      'event-1',
      'exhibitor-1',
      deps,
    );
    expect(result).toMatchObject({
      ok: true,
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    });
    expect(deps.startPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 82, exhibitorName: 'amazing.' }),
    );
    expect(deps.recordLink).toHaveBeenCalledWith('event-1', 'exhibitor-1', {
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
      checkoutSessionId: 'cs_1',
    });
  });

  it('再発行は新しいリンクで上書きする', async () => {
    const { deps } = fakeDeps({
      getPlacement: vi.fn(async () =>
        fakePlacement({
          checkoutUrl: 'https://checkout.stripe.com/pay/cs_old',
          checkoutSessionId: 'cs_old',
        }),
      ),
    });
    const result = await issueAdvertiserPaymentLink(
      'event-1',
      'exhibitor-1',
      deps,
    );
    expect(result.ok).toBe(true);
    expect(deps.recordLink).toHaveBeenCalledWith(
      'event-1',
      'exhibitor-1',
      expect.objectContaining({ checkoutSessionId: 'cs_1' }),
    );
  });

  it('入金確認済みには発行できない（409）', async () => {
    const { deps } = fakeDeps({
      getPlacement: vi.fn(async () => fakePlacement({ status: 'active' })),
    });
    const result = await issueAdvertiserPaymentLink(
      'event-1',
      'exhibitor-1',
      deps,
    );
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(deps.startPayment).not.toHaveBeenCalled();
  });

  it('料金未設定・0円では理由付きで400', async () => {
    const unset = fakeDeps({
      loadEvent: vi.fn(async () => fakeEvent({ adsPrice: null })),
    });
    expect(
      await issueAdvertiserPaymentLink('event-1', 'exhibitor-1', unset.deps),
    ).toMatchObject({ ok: false, status: 400 });

    const free = fakeDeps({
      loadEvent: vi.fn(async () => fakeEvent({ adsPrice: 0 })),
    });
    expect(
      await issueAdvertiserPaymentLink('event-1', 'exhibitor-1', free.deps),
    ).toMatchObject({ ok: false, status: 400 });
  });

  it('課金オプション未契約・Stripe未設定では400', async () => {
    const optionOff = fakeDeps({
      findOrganizer: vi.fn(async () => ({
        contractId: 'contract-1',
        billingOptionEnabled: false,
      })),
    });
    expect(
      await issueAdvertiserPaymentLink(
        'event-1',
        'exhibitor-1',
        optionOff.deps,
      ),
    ).toMatchObject({ ok: false, status: 400 });

    const notConfigured = fakeDeps({
      stripeConfigured: vi.fn(async () => false),
    });
    expect(
      await issueAdvertiserPaymentLink(
        'event-1',
        'exhibitor-1',
        notConfigured.deps,
      ),
    ).toMatchObject({ ok: false, status: 400 });
  });

  it('広告主が見つからなければ404', async () => {
    const { deps } = fakeDeps({
      exhibitorName: vi.fn(async () => null),
    });
    expect(
      await issueAdvertiserPaymentLink('event-1', 'missing', deps),
    ).toMatchObject({ ok: false, status: 404 });
  });

  it('Stripe発行の失敗はそのまま返す', async () => {
    const { deps } = fakeDeps({
      startPayment: vi.fn(async () => ({
        ok: false as const,
        status: 502,
        error: '支払いページの発行に失敗しました',
      })),
    });
    expect(
      await issueAdvertiserPaymentLink('event-1', 'exhibitor-1', deps),
    ).toMatchObject({ ok: false, status: 502 });
    expect(deps.recordLink).not.toHaveBeenCalled();
  });
});

describe('handleAdvertiserPaymentLinkStripePayment', () => {
  it('発行したセッションの支払い完了で入金確認になる', async () => {
    const { deps } = fakeDeps({
      getPlacement: vi.fn(async () =>
        fakePlacement({ checkoutSessionId: 'cs_1' }),
      ),
    });
    expect(
      await handleAdvertiserPaymentLinkStripePayment(paidEvent(), deps),
    ).toBe(true);
    expect(deps.markAdPaid).toHaveBeenCalledWith('event-1', 'exhibitor-1');
  });

  it('別のセッション（店舗課金の支払いなど）では入金確認にしない', async () => {
    const { deps } = fakeDeps({
      getPlacement: vi.fn(async () =>
        fakePlacement({ checkoutSessionId: 'cs_1' }),
      ),
    });
    expect(
      await handleAdvertiserPaymentLinkStripePayment(
        paidEvent({ id: 'cs_other' }),
        deps,
      ),
    ).toBe(false);
    expect(deps.markAdPaid).not.toHaveBeenCalled();
  });

  it('リンク未発行・入金確認済み・未払いでは何もしない', async () => {
    const notIssued = fakeDeps({
      getPlacement: vi.fn(async () => fakePlacement()),
    });
    expect(
      await handleAdvertiserPaymentLinkStripePayment(
        paidEvent(),
        notIssued.deps,
      ),
    ).toBe(false);

    const alreadyPaid = fakeDeps({
      getPlacement: vi.fn(async () =>
        fakePlacement({ status: 'active', checkoutSessionId: 'cs_1' }),
      ),
    });
    expect(
      await handleAdvertiserPaymentLinkStripePayment(
        paidEvent(),
        alreadyPaid.deps,
      ),
    ).toBe(false);

    const unpaid = fakeDeps({
      getPlacement: vi.fn(async () =>
        fakePlacement({ checkoutSessionId: 'cs_1' }),
      ),
    });
    expect(
      await handleAdvertiserPaymentLinkStripePayment(
        paidEvent({ payment_status: 'unpaid' }),
        unpaid.deps,
      ),
    ).toBe(false);
    expect(unpaid.deps.markAdPaid).not.toHaveBeenCalled();
  });
});
