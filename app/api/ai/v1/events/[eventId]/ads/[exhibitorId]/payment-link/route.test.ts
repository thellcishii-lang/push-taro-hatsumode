// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment-link/route.test.ts
// AI編集の広告料金支払いリンク発行 API:
// - 認証で弾かれたら発行しない
// - 正常時は管理画面と同じ発行処理を通し、checkoutUrl と履歴が返る
// - 発行できない理由（lib の 400/409）はそのまま返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  issueAdvertiserPaymentLink: vi.fn(),
  getExhibitor: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/advertiser-payment-link', () => ({
  issueAdvertiserPaymentLink: mocks.issueAdvertiserPaymentLink,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const PLACEMENT = {
  exhibitorId: EXHIBITOR_ID,
  status: 'unpaid',
  monthlyAmount: 0,
  paidAt: null,
  paidNote: null,
  paymentSource: null,
  checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
  checkoutSessionId: 'cs_1',
  checkoutIssuedAt: '2026-12-12T09:00:00.000Z',
  updatedAt: '2026-12-12T09:00:00.000Z',
};

function postRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/ads/${EXHIBITOR_ID}/payment-link`,
    {
      method: 'POST',
      headers: { 'X-AI-Key': 'secret' },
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
    event: { id: EVENT_ID, name: 'テスト神社 初詣', defaultLocale: 'ja' },
  });
  mocks.issueAdvertiserPaymentLink.mockResolvedValue({
    ok: true,
    checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    placement: PLACEMENT,
  });
  mocks.getExhibitor.mockResolvedValue({ id: EXHIBITOR_ID, name: '協賛社A' });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment-link', () => {
  it('認証で弾かれたら発行しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: '認証エラー' }, { status: 401 }),
    });
    const res = await POST(postRequest(), params);
    expect(res.status).toBe(401);
    expect(mocks.issueAdvertiserPaymentLink).not.toHaveBeenCalled();
  });

  it('正常時は checkoutUrl を返し、編集履歴に残す', async () => {
    const res = await POST(postRequest(), params);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.checkoutUrl).toBe('https://checkout.stripe.com/pay/cs_1');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ target: 'ads' }),
    );
  });

  it('発行できない理由はそのまま返す', async () => {
    mocks.issueAdvertiserPaymentLink.mockResolvedValue({
      ok: false,
      status: 409,
      error: '入金確認済みです',
    });
    const res = await POST(postRequest(), params);
    expect(res.status).toBe(409);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
