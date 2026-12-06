// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment/route.test.ts
// AI編集の広告入金確認 API:
// - 認証で弾かれたら記録しない
// - action が不正なら 400
// - 正常時は管理画面と同じ記録処理を通し、履歴が残る
// - 出店者が無ければ lib の 404 をそのまま返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  setAdPayment: vi.fn(),
  getExhibitor: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-ads', () => ({
  setAdPayment: mocks.setAdPayment,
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
  status: 'active',
  monthlyAmount: 10000,
  paidAt: '2026-12-20T00:00:00.000Z',
  paidNote: null,
  updatedAt: '2026-12-20T00:00:00.000Z',
};

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/ads/${EXHIBITOR_ID}/payment`,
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
    event: { id: EVENT_ID, name: 'テスト神社 初詣', defaultLocale: 'ja' },
  });
  mocks.setAdPayment.mockResolvedValue({ ok: true, placement: PLACEMENT });
  mocks.getExhibitor.mockResolvedValue({ id: EXHIBITOR_ID, name: '協賛社A' });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment', () => {
  it('認証で弾かれたらそのエラーを返し、記録しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest({ action: 'paid' }), params);
    expect(response.status).toBe(401);
    expect(mocks.setAdPayment).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('action が不正なら 400 で、記録しない', async () => {
    const response = await POST(postRequest({ action: 'refunded' }), params);
    expect(response.status).toBe(400);
    expect(mocks.setAdPayment).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('入金確認を記録でき、履歴が残る', async () => {
    const response = await POST(
      postRequest({ action: 'paid', note: '12/20 振込確認' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.setAdPayment).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'paid',
      '12/20 振込確認',
    );
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.placement.status).toBe('active');
    expect(body.summary).toContain('広告の入金を確認しました');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'update', target: 'ads' }),
    );
  });

  it('出店者が無ければ 404 をそのまま返し、履歴を残さない', async () => {
    mocks.setAdPayment.mockResolvedValue({
      ok: false,
      status: 404,
      error: '出店者が見つかりません',
    });
    const response = await POST(postRequest({ action: 'paid' }), params);
    expect(response.status).toBe(404);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
