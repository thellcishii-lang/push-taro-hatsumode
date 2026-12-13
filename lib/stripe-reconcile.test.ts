// lib/stripe-reconcile.test.ts
// Stripe 支払いの突き合わせ（sync-on-read）:
// - 支払い済みセッションで課金が paid 化へ進む（Webhook と同じ適用経路）
// - 未払いセッションはそのまま、支払い済み記録には触らない
// - Stripe への問い合わせ失敗は飲み込んで続行する
// - 広告の入金記録も同じく入金確認へ進む
// - 月額はセッション完了→サブスクリプション→請求書支払いの順で進む
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { ShopBilling, StripeWebhookEventLike } from './event-billing';
import type { AdPlacement } from './event-ads';

const {
  RECONCILE_LIMIT,
  adPlacementNeedsReconcile,
  reconcileAdPlacements,
  reconcileEventPayments,
  reconcileShopBillings,
  shopBillingNeedsReconcile,
} = await import('./stripe-reconcile');
type StripeReconcileDeps = import('./stripe-reconcile').StripeReconcileDeps;

const db = {} as Firestore;
const CONTRACT_ID = 'contract-1';

function billing(overrides: Partial<ShopBilling> = {}): ShopBilling {
  return {
    exhibitorId: 'shop-1',
    billingType: 'one-time',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: null,
    stripePaymentIntentId: null,
    stripeAccountId: 'acct_1',
    amount: 100,
    status: 'none',
    currentPeriodEnd: null,
    checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    checkoutSessionId: 'cs_1',
    canceledByAdmin: false,
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function placement(overrides: Partial<AdPlacement> = {}): AdPlacement {
  return {
    exhibitorId: 'shop-1',
    status: 'unpaid',
    monthlyAmount: 10000,
    paidAt: null,
    paidNote: null,
    paymentSource: null,
    checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    checkoutSessionId: 'cs_1',
    checkoutIssuedAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function paidSession(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'cs_1',
    mode: 'payment',
    status: 'complete',
    payment_status: 'paid',
    amount_total: 100,
    payment_intent: 'pi_1',
    customer: 'cus_1',
    created: 1_762_000_000,
    metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
    ...overrides,
  };
}

function createDeps(
  overrides: Partial<StripeReconcileDeps> = {},
): StripeReconcileDeps & {
  retrieveCheckoutSession: ReturnType<typeof vi.fn>;
  retrieveSubscription: ReturnType<typeof vi.fn>;
  retrieveInvoice: ReturnType<typeof vi.fn>;
  applyEvent: ReturnType<typeof vi.fn>;
  handleAdvertiserPaymentLink: ReturnType<typeof vi.fn>;
  handleAdsApplication: ReturnType<typeof vi.fn>;
  logError: ReturnType<typeof vi.fn>;
} {
  return {
    retrieveCheckoutSession: vi.fn(async () => paidSession()),
    retrieveSubscription: vi.fn(async () => null),
    retrieveInvoice: vi.fn(async () => null),
    applyEvent: vi.fn(async () => ({ applied: true, duplicate: false })),
    handleAdvertiserPaymentLink: vi.fn(async () => true),
    handleAdsApplication: vi.fn(async () => false),
    logError: vi.fn(),
    ...overrides,
  } as ReturnType<typeof createDeps>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('shopBillingNeedsReconcile', () => {
  it('未払いでセッション発行済みの一括払いは対象', () => {
    expect(shopBillingNeedsReconcile(billing())).toBe(true);
  });

  it('支払い済み・有効・解約済みは対象外', () => {
    expect(shopBillingNeedsReconcile(billing({ status: 'paid' }))).toBe(false);
    expect(
      shopBillingNeedsReconcile(
        billing({
          billingType: 'subscription',
          status: 'active',
          stripeSubscriptionId: 'sub_1',
        }),
      ),
    ).toBe(false);
    expect(shopBillingNeedsReconcile(billing({ status: 'canceled' }))).toBe(
      false,
    );
  });

  it('セッションもサブスクリプションも無い記録は対象外', () => {
    expect(
      shopBillingNeedsReconcile(billing({ checkoutSessionId: null })),
    ).toBe(false);
  });

  it('月額はサブスクリプション紐づけ済みで未有効なら対象', () => {
    expect(
      shopBillingNeedsReconcile(
        billing({
          billingType: 'subscription',
          status: 'past_due',
          checkoutSessionId: null,
          stripeSubscriptionId: 'sub_1',
        }),
      ),
    ).toBe(true);
  });
});

describe('adPlacementNeedsReconcile', () => {
  it('未入金でセッション発行済みは対象、入金確認済み・終了は対象外', () => {
    expect(adPlacementNeedsReconcile(placement())).toBe(true);
    expect(adPlacementNeedsReconcile(placement({ status: 'active' }))).toBe(
      false,
    );
    expect(adPlacementNeedsReconcile(placement({ status: 'canceled' }))).toBe(
      false,
    );
    expect(
      adPlacementNeedsReconcile(placement({ checkoutSessionId: null })),
    ).toBe(false);
  });
});

describe('reconcileShopBillings: 一括払い', () => {
  it('支払い済みセッションで Webhook と同じ適用経路へ渡し、広告側の後続処理も行う', async () => {
    const deps = createDeps();
    const result = await reconcileShopBillings(db, CONTRACT_ID, [billing()], deps);
    expect(result).toEqual({ checked: 1, flipped: 1 });
    expect(deps.retrieveCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ exhibitorId: 'shop-1' }),
      'cs_1',
    );
    const event = deps.applyEvent.mock.calls[0][0] as StripeWebhookEventLike;
    expect(event.type).toBe('checkout.session.completed');
    expect(event.id).toBe('reconcile:cs:cs_1');
    expect(event.data.object).toMatchObject({
      id: 'cs_1',
      payment_status: 'paid',
    });
    expect(deps.handleAdvertiserPaymentLink).toHaveBeenCalledWith(event);
    expect(deps.handleAdsApplication).toHaveBeenCalledWith(event);
  });

  it('未払いセッションはそのまま（適用しない）', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        paidSession({ status: 'open', payment_status: 'unpaid' }),
      ),
    });
    const result = await reconcileShopBillings(db, CONTRACT_ID, [billing()], deps);
    expect(result).toEqual({ checked: 1, flipped: 0 });
    expect(deps.applyEvent).not.toHaveBeenCalled();
  });

  it('支払い済みの課金には問い合わせない', async () => {
    const deps = createDeps();
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [billing({ status: 'paid', stripePaymentIntentId: 'pi_1' })],
      deps,
    );
    expect(result).toEqual({ checked: 0, flipped: 0 });
    expect(deps.retrieveCheckoutSession).not.toHaveBeenCalled();
  });

  it('Stripe への問い合わせ失敗は飲み込んで次の記録へ進む', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async (_billing, sessionId: string) => {
        if (sessionId === 'cs_bad') throw new Error('stripe unreachable');
        return paidSession({ id: sessionId });
      }),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [
        billing({ exhibitorId: 'shop-bad', checkoutSessionId: 'cs_bad' }),
        billing({ exhibitorId: 'shop-2', checkoutSessionId: 'cs_2' }),
      ],
      deps,
    );
    expect(result).toEqual({ checked: 2, flipped: 1 });
    expect(deps.logError).toHaveBeenCalled();
  });

  it('決済経路が用意できない記録（取得が null）は静かに飛ばす', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () => null),
    });
    const result = await reconcileShopBillings(db, CONTRACT_ID, [billing()], deps);
    expect(result).toEqual({ checked: 1, flipped: 0 });
    expect(deps.applyEvent).not.toHaveBeenCalled();
    expect(deps.logError).not.toHaveBeenCalled();
  });

  it('問い合わせは上限件数まで', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        paidSession({ status: 'open', payment_status: 'unpaid' }),
      ),
    });
    const billings = Array.from({ length: RECONCILE_LIMIT + 5 }, (_, i) =>
      billing({ exhibitorId: `shop-${i}`, checkoutSessionId: `cs_${i}` }),
    );
    const result = await reconcileShopBillings(db, CONTRACT_ID, billings, deps);
    expect(result.checked).toBe(RECONCILE_LIMIT);
    expect(deps.retrieveCheckoutSession).toHaveBeenCalledTimes(RECONCILE_LIMIT);
  });
});

describe('reconcileShopBillings: 月額サブスクリプション', () => {
  it('セッション完了→サブスクリプション有効→請求書支払いの順で Webhook 相当の効果を適用する', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        paidSession({
          mode: 'subscription',
          payment_status: 'paid',
          subscription: 'sub_1',
        }),
      ),
      retrieveSubscription: vi.fn(async () => ({
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        current_period_end: 1_765_000_000,
        latest_invoice: 'in_1',
        metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
      })),
      retrieveInvoice: vi.fn(async () => ({
        id: 'in_1',
        subscription: 'sub_1',
        customer: 'cus_1',
        status: 'paid',
        amount_paid: 3000,
        status_transitions: { paid_at: 1_762_000_000 },
      })),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [billing({ billingType: 'subscription', amount: 3000 })],
      deps,
    );
    expect(result.flipped).toBe(1);
    const types = deps.applyEvent.mock.calls.map(
      (call) => (call[0] as StripeWebhookEventLike).type,
    );
    expect(types).toEqual([
      'checkout.session.completed',
      'customer.subscription.updated',
      'invoice.paid',
    ]);
    const invoiceEvent = deps.applyEvent.mock.calls[2][0] as StripeWebhookEventLike;
    expect(invoiceEvent.id).toBe('reconcile:invoice:in_1');
  });

  it('サブスクリプション紐づけ済みで状態が同じなら書き直さない', async () => {
    const deps = createDeps({
      retrieveSubscription: vi.fn(async () => ({
        id: 'sub_1',
        customer: 'cus_1',
        status: 'past_due',
        current_period_end: 1_765_000_000,
        latest_invoice: 'in_1',
        metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
      })),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [
        billing({
          billingType: 'subscription',
          status: 'past_due',
          checkoutSessionId: null,
          stripeSubscriptionId: 'sub_1',
          currentPeriodEnd: new Date(1_765_000_000 * 1000).toISOString(),
        }),
      ],
      deps,
    );
    expect(result.flipped).toBe(0);
    expect(deps.applyEvent).not.toHaveBeenCalled();
    // 未払い確定でない間は請求書の反映もしない
    expect(deps.retrieveInvoice).not.toHaveBeenCalled();
  });

  it('未払い確定（suspended）から支払い復旧で active へ進む', async () => {
    const deps = createDeps({
      retrieveSubscription: vi.fn(async () => ({
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        current_period_end: 1_765_000_000,
        latest_invoice: 'in_2',
        metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
      })),
      retrieveInvoice: vi.fn(async () => ({
        id: 'in_2',
        subscription: 'sub_1',
        customer: 'cus_1',
        status: 'paid',
        amount_paid: 3000,
      })),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [
        billing({
          billingType: 'subscription',
          status: 'suspended',
          checkoutSessionId: null,
          stripeSubscriptionId: 'sub_1',
        }),
      ],
      deps,
    );
    expect(result.flipped).toBe(1);
    const types = deps.applyEvent.mock.calls.map(
      (call) => (call[0] as StripeWebhookEventLike).type,
    );
    expect(types).toEqual(['customer.subscription.updated', 'invoice.paid']);
  });
});

describe('reconcileAdPlacements', () => {
  it('支払い済みセッションで課金の反映の後に広告の入金確認へ進む', async () => {
    const deps = createDeps();
    const result = await reconcileAdPlacements(
      db,
      CONTRACT_ID,
      [placement()],
      [billing()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 1 });
    const event = deps.applyEvent.mock.calls[0][0] as StripeWebhookEventLike;
    expect(event.type).toBe('checkout.session.completed');
    expect(event.data.object).toMatchObject({ id: 'cs_1' });
    expect(deps.handleAdvertiserPaymentLink).toHaveBeenCalledWith(event);
    expect(deps.handleAdsApplication).toHaveBeenCalledWith(event);
  });

  it('未払いセッションでは入金確認しない', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        paidSession({ status: 'open', payment_status: 'unpaid' }),
      ),
    });
    const result = await reconcileAdPlacements(
      db,
      CONTRACT_ID,
      [placement()],
      [billing()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 0 });
    expect(deps.handleAdvertiserPaymentLink).not.toHaveBeenCalled();
  });

  it('入金確認済みの広告には問い合わせない', async () => {
    const deps = createDeps();
    const result = await reconcileAdPlacements(
      db,
      CONTRACT_ID,
      [placement({ status: 'active', paymentSource: 'stripe' })],
      [billing()],
      deps,
    );
    expect(result).toEqual({ checked: 0, flipped: 0 });
    expect(deps.retrieveCheckoutSession).not.toHaveBeenCalled();
  });

  it('課金の反映が失敗しても広告の入金確認は試みる', async () => {
    const deps = createDeps({
      applyEvent: vi.fn(async () => {
        throw new Error('firestore down');
      }),
    });
    const result = await reconcileAdPlacements(
      db,
      CONTRACT_ID,
      [placement()],
      [billing()],
      deps,
    );
    expect(result.flipped).toBe(1);
    expect(deps.handleAdvertiserPaymentLink).toHaveBeenCalled();
    expect(deps.logError).toHaveBeenCalled();
  });
});

describe('reconcileEventPayments', () => {
  it('課金と広告の両方を突き合わせ、合計を返す', async () => {
    const deps = createDeps();
    const result = await reconcileEventPayments(
      db,
      CONTRACT_ID,
      [billing()],
      [placement()],
      deps,
    );
    expect(result.checked).toBe(2);
    expect(result.flipped).toBe(2);
  });

  it('全体が失敗しても例外を投げない', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const result = await reconcileEventPayments(
      db,
      CONTRACT_ID,
      [billing()],
      [placement()],
      deps,
    );
    expect(result.flipped).toBe(0);
  });
});
