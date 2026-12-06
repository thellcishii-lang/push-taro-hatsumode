// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/cancel/route.test.ts
// AI編集の出店者課金（集金）解約 API:
// - 認証で弾かれたら解約しない
// - 集金オプションが無効な契約は 404
// - 課金が無ければ lib の 404、一括払いは lib の 400 をそのまま返す
// - 解約できたら履歴が残る
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getExhibitor: vi.fn(),
  findEnabledBillingOrganizer: vi.fn(),
  cancelShopBilling: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
}));
vi.mock('@/lib/event-billing', () => ({
  findEnabledBillingOrganizer: mocks.findEnabledBillingOrganizer,
  cancelShopBilling: mocks.cancelShopBilling,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

function postRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/shop-billings/${EXHIBITOR_ID}/cancel`,
    { method: 'POST', headers: { 'X-AI-Key': 'secret' } },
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
  mocks.cancelShopBilling.mockResolvedValue({
    ok: true,
    billing: { exhibitorId: EXHIBITOR_ID, status: 'canceled' },
  });
  mocks.getExhibitor.mockResolvedValue({ id: EXHIBITOR_ID, name: 'test 屋台' });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/cancel', () => {
  it('認証で弾かれたらそのエラーを返し、解約しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.cancelShopBilling).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('集金オプションが無効な契約は 404 で、解約しない', async () => {
    mocks.findEnabledBillingOrganizer.mockResolvedValue(null);
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(404);
    expect(mocks.findEnabledBillingOrganizer).toHaveBeenCalledWith('owner-1');
    expect(mocks.cancelShopBilling).not.toHaveBeenCalled();
  });

  it('解約でき、履歴が残る', async () => {
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(200);
    expect(mocks.cancelShopBilling).toHaveBeenCalledWith(
      {},
      'contract-1',
      EVENT_ID,
      EXHIBITOR_ID,
    );
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.billing.status).toBe('canceled');
    expect(body.summary).toContain('出店者課金を解約しました');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'update', target: 'shop-billings' }),
    );
  });

  it('課金が無ければ 404 をそのまま返し、履歴を残さない', async () => {
    mocks.cancelShopBilling.mockResolvedValue({
      ok: false,
      status: 404,
      error: '課金が見つかりません',
    });
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(404);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('一括払いは 400 をそのまま返す', async () => {
    mocks.cancelShopBilling.mockResolvedValue({
      ok: false,
      status: 400,
      error:
        '一括払いの課金は解約できません。返金はStripeの管理画面で行ってください',
    });
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('一括払いの課金は解約できません');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
