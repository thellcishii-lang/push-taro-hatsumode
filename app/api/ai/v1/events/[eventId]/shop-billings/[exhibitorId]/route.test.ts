// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/route.test.ts
// AI編集の出店者課金（集金）発行 API: 管理画面の発行と同じ検証・
// ガードを通ること（オプション OFF は 404、初詣は一括払いのみ、
// 既存の有効な課金がある間は 409）、発行できたら支払いページの
// URL を返し、履歴が残る（履歴の要約に URL は含めない）ことを検証する。
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getExhibitor: vi.fn(),
  findEnabledBillingOrganizer: vi.fn(),
  getShopBilling: vi.fn(),
  startShopBilling: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return { ...actual, getExhibitor: mocks.getExhibitor };
});
vi.mock('@/lib/event-billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-billing')>();
  return {
    ...actual,
    findEnabledBillingOrganizer: mocks.findEnabledBillingOrganizer,
    getShopBilling: mocks.getShopBilling,
    startShopBilling: mocks.startShopBilling,
  };
});
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';
const CHECKOUT_URL = 'https://checkout.stripe.com/pay/cs_1';

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/shop-billings/${EXHIBITOR_ID}`,
    {
      method: 'POST',
      headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, exhibitorId: EXHIBITOR_ID }),
};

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
  mocks.getExhibitor.mockResolvedValue({
    id: EXHIBITOR_ID,
    name: 'test 屋台',
    email: 'a@example.com',
    billingSuspended: false,
  });
  mocks.getShopBilling.mockResolvedValue(null);
  mocks.startShopBilling.mockResolvedValue({
    ok: true,
    billing: { exhibitorId: EXHIBITOR_ID, status: 'none' },
    checkoutUrl: CHECKOUT_URL,
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]', () => {
  it('認証で弾かれたらそのエラーを返し、発行しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(401);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('集金オプションが無効な契約は 404 で、発行しない', async () => {
    mocks.findEnabledBillingOrganizer.mockResolvedValue(null);
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(404);
    expect(mocks.findEnabledBillingOrganizer).toHaveBeenCalledWith('owner-1');
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('金額が不正なら 400', async () => {
    const response = await POST(
      postRequest({ amount: 10, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('形態未指定は 400（初詣は一括払いのみ）', async () => {
    const response = await POST(postRequest({ amount: 12000 }), params);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('一括払いのみ');
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('月額サブスクの指定は 400（初詣は一括払いのみ）', async () => {
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'subscription' }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('出店者がいなければ 404', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(404);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('有効な月額サブスクがある間は 409', async () => {
    mocks.getShopBilling.mockResolvedValue({
      exhibitorId: EXHIBITOR_ID,
      billingType: 'subscription',
      status: 'active',
      stripeSubscriptionId: 'sub_1',
    });
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(409);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('支払い済みの一括課金がある間は 409', async () => {
    mocks.getShopBilling.mockResolvedValue({
      exhibitorId: EXHIBITOR_ID,
      billingType: 'one-time',
      status: 'paid',
      stripeSubscriptionId: null,
    });
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(409);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('発行でき、支払いページの URL を返し、履歴が残る（要約に URL は含めない）', async () => {
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.startShopBilling).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        contractId: 'contract-1',
        eventId: EVENT_ID,
        exhibitorId: EXHIBITOR_ID,
        exhibitorName: 'test 屋台',
        amount: 12000,
        billingType: 'one-time',
      }),
    );
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.checkoutUrl).toBe(CHECKOUT_URL);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'create', target: 'shop-billings' }),
    );
    const logEntry = mocks.recordAiEditLog.mock.calls[0][2];
    expect(logEntry.summary).toContain('出店者課金を発行しました');
    expect(logEntry.summary).toContain('12000円');
    expect(logEntry.summary).not.toContain(CHECKOUT_URL);
    expect(body.summary).not.toContain(CHECKOUT_URL);
  });

  it('Stripe 未設定などの lib の失敗は status と内容が伝わる', async () => {
    mocks.startShopBilling.mockResolvedValue({
      ok: false,
      status: 400,
      error:
        'Stripeの準備ができていません。課金管理の「Stripeを接続する」から接続するか、接続を使わない場合はAPIキーとWebhookシークレットを保存してください',
    });
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('Stripeの準備ができていません');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('予期しない例外は 502', async () => {
    mocks.startShopBilling.mockRejectedValue(new Error('network down'));
    const response = await POST(
      postRequest({ amount: 12000, billingType: 'one-time' }),
      params,
    );
    expect(response.status).toBe(502);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
