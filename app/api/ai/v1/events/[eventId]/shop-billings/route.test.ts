// app/api/ai/v1/events/[eventId]/shop-billings/route.test.ts
// AI編集の出店者課金（集金）状態確認 API:
// - 認証で弾かれたら何も取得しない
// - 集金オプションが無効な契約は 404（存在自体を隠す）
// - 正常時は管理画面と同じ課金状態・支払い記録・合計と集計を返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  listExhibitors: vi.fn(),
  findEnabledBillingOrganizer: vi.fn(),
  listShopBillings: vi.fn(),
  listBillingPayments: vi.fn(),
  summarizePaymentsByMonth: vi.fn(),
  summarizeBillingPayments: vi.fn(),
  reconcileEventPayments: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-ads', () => ({
  listAdPlacements: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
}));
vi.mock('@/lib/event-billing', () => ({
  findEnabledBillingOrganizer: mocks.findEnabledBillingOrganizer,
  listShopBillings: mocks.listShopBillings,
  listBillingPayments: mocks.listBillingPayments,
  summarizePaymentsByMonth: mocks.summarizePaymentsByMonth,
  summarizeBillingPayments: mocks.summarizeBillingPayments,
  manualAdPaymentRecords: vi.fn(() => []),
}));
vi.mock('@/lib/stripe-reconcile', () => ({
  reconcileEventPayments: mocks.reconcileEventPayments,
}));

import { GET } from './route';

const EVENT_ID = 'event-1';

const BILLING = {
  exhibitorId: 'exhibitor-1',
  billingType: 'one-time',
  stripeCustomerId: 'cus_1',
  stripeSubscriptionId: null,
  stripePaymentIntentId: 'pi_1',
  amount: 12000,
  status: 'paid',
  currentPeriodEnd: null,
  checkoutUrl: null,
  checkoutSessionId: 'cs_1',
  canceledByAdmin: false,
  updatedAt: '2026-12-20T00:00:00.000Z',
};

const PAYMENT = {
  id: 'evt_stripe_1',
  exhibitorId: 'exhibitor-1',
  amount: 12000,
  status: 'paid',
  paidAt: '2026-12-20T00:00:00.000Z',
  occurredAt: '2026-12-20T00:00:00.000Z',
  stripeEventId: 'evt_stripe_1',
  stripeInvoiceId: null,
};

function getRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/shop-billings`,
    { method: 'GET', headers: { 'X-AI-Key': 'secret' } },
  );
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      name: 'テスト神社 初詣',
      defaultLocale: 'ja',
      ownerUid: 'owner-1',
    },
  });
  mocks.findEnabledBillingOrganizer.mockResolvedValue({
    contractId: 'contract-1',
    ownerUid: 'owner-1',
    billingOptionEnabled: true,
  });
  mocks.listExhibitors.mockResolvedValue([
    { id: 'exhibitor-1', name: 'test 屋台', email: 'a@example.com' },
  ]);
  mocks.listShopBillings.mockResolvedValue([BILLING]);
  mocks.listBillingPayments.mockResolvedValue([PAYMENT]);
  mocks.summarizePaymentsByMonth.mockReturnValue({
    currentMonthKey: '2026-12',
    currentMonthTotal: 12000,
    previousMonthKey: '2026-11',
    previousMonthTotal: 0,
  });
  mocks.summarizeBillingPayments.mockReturnValue({
    daily: [],
    monthly: [
      { period: '2026-12', paidCount: 1, paidAmount: 12000, failedCount: 0 },
    ],
    yearly: [],
    shopMonthly: [],
    totalPaidCount: 1,
    totalPaidAmount: 12000,
    totalFailedCount: 0,
  });
  mocks.reconcileEventPayments.mockResolvedValue({ checked: 0, flipped: 0 });
});

describe('GET /api/ai/v1/events/[eventId]/shop-billings', () => {
  it('認証で弾かれたらそのエラーを返し、何も取得しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.findEnabledBillingOrganizer).not.toHaveBeenCalled();
    expect(mocks.listShopBillings).not.toHaveBeenCalled();
  });

  it('集金オプションが無効な契約は 404 で、一覧を取得しない', async () => {
    mocks.findEnabledBillingOrganizer.mockResolvedValue(null);
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(404);
    // 契約の解決はイベントの所有者（ownerUid）から行う
    expect(mocks.findEnabledBillingOrganizer).toHaveBeenCalledWith('owner-1');
    expect(mocks.listShopBillings).not.toHaveBeenCalled();
    expect(mocks.listBillingPayments).not.toHaveBeenCalled();
  });

  it('課金状態・支払い記録・合計・集計を返す', async () => {
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitors).toEqual([{ id: 'exhibitor-1', name: 'test 屋台' }]);
    expect(body.billings).toHaveLength(1);
    expect(body.billings[0].status).toBe('paid');
    expect(body.payments).toHaveLength(1);
    expect(body.summary.currentMonthKey).toBe('2026-12');
    expect(body.summary.currentMonthTotal).toBe(12000);
    expect(body.aggregate.totalPaidAmount).toBe(12000);
    expect(mocks.listBillingPayments).toHaveBeenCalledWith({}, EVENT_ID, 50);
    expect(mocks.listBillingPayments).toHaveBeenCalledWith({}, EVENT_ID, 1000);
    // 管理画面と同じく応答前に Stripe 突き合わせが走る
    expect(mocks.reconcileEventPayments).toHaveBeenCalledWith(
      {},
      'contract-1',
      expect.any(Array),
      expect.any(Array),
    );
  });
});
