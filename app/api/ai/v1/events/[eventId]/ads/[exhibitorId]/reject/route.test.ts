// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/reject/route.test.ts
// AI編集の広告却下 API:
// - 認証で弾かれたら却下しない
// - 正常時は管理画面と同じ却下処理を通し、履歴が残る
// - 申請中が無ければ lib の 409 をそのまま返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  rejectShopAd: vi.fn(),
  getExhibitor: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-ads', () => ({
  rejectShopAd: mocks.rejectShopAd,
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

const REJECTED_AD = {
  live: null,
  pending: null,
  pendingSubmittedAt: null,
  approvedAt: null,
  lastRejectedAt: '2026-12-20T00:00:00.000Z',
  couponId: null,
};

function postRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/ads/${EXHIBITOR_ID}/reject`,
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
    event: { id: EVENT_ID, name: 'テスト神社 初詣', defaultLocale: 'ja' },
  });
  mocks.rejectShopAd.mockResolvedValue({ ok: true, ad: REJECTED_AD });
  mocks.getExhibitor.mockResolvedValue({ id: EXHIBITOR_ID, name: '協賛社A' });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/ads/[exhibitorId]/reject', () => {
  it('認証で弾かれたらそのエラーを返し、却下しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.rejectShopAd).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('却下でき、履歴が残る', async () => {
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(200);
    expect(mocks.rejectShopAd).toHaveBeenCalledWith(EVENT_ID, EXHIBITOR_ID);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.summary).toContain('広告を却下しました');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'reject', target: 'ads' }),
    );
  });

  it('申請中が無ければ 409 をそのまま返し、履歴を残さない', async () => {
    mocks.rejectShopAd.mockResolvedValue({
      ok: false,
      status: 409,
      error: '承認待ちの広告がありません',
    });
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('承認待ちの広告がありません');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
