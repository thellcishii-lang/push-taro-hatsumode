// app/api/ai/v1/events/[eventId]/coupons/[couponId]/route.test.ts
// AI編集のクーポン削除 API:
// - 認証で弾かれたら削除しない
// - 正常時は deleteCoupon で消し、履歴（action='delete'）が残る
// - 存在しない id は 404
// - 取得記録が残っているクーポンは 409 で、削除も履歴もしない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
  deleteCoupon: mocks.deleteCoupon,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE, PUT } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

const COUPON = {
  id: COUPON_ID,
  exhibitorId: 'exhibitor-1',
  exhibitorName: 'test 屋台',
  title: 'りんご飴',
  description: '',
  titleI18n: {},
  descriptionI18n: {},
  keywords: [],
  active: true,
  imageUrl: null,
};

function deleteRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/coupons/${COUPON_ID}`,
    { method: 'DELETE', headers: { 'X-AI-Key': 'secret' } },
  );
}

function putRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/coupons/${COUPON_ID}`,
    {
      method: 'PUT',
      headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

function callPut(body: unknown) {
  return PUT(putRequest(body), {
    params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: COUPON });
  mocks.getCoupon.mockResolvedValue(COUPON);
  mocks.updateCoupon.mockImplementation(
    async (
      _eventId: string,
      _couponId: string,
      input: { imageUrl?: string | null },
    ) => ({
      ...COUPON,
      imageUrl:
        input.imageUrl !== undefined ? input.imageUrl : COUPON.imageUrl,
    }),
  );
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/coupons/[couponId]', () => {
  it('認証で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('対象のクーポンだけを削除し、履歴が残る', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.summary).toContain('クーポンを削除しました');
    expect(body.summary).toContain('りんご飴');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'delete',
        target: `coupons/${COUPON_ID}`,
      }),
    );
  });

  it('存在しない id は 404', async () => {
    mocks.deleteCoupon.mockResolvedValue({ ok: false, reason: 'not-found' });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, couponId: 'missing' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('取得記録が残っているクーポンは 409 で、非公開化を案内する', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: COUPON,
      claimedCount: 5,
      redeemedCount: 2,
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }),
    });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('取得記録が残っているため削除できません');
    expect(body.error).toContain('取得5件');
    expect(body.error).toContain('消込済み2件');
    expect(body.error).toContain('非公開化');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});

describe('PUT /api/ai/v1/events/[eventId]/coupons/[couponId]（画像）', () => {
  it('imageUrl を updateCoupon に渡し、変更後のクーポンを返す', async () => {
    const response = await callPut({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({ imageUrl: 'https://example.com/new.jpg' }),
    );
    const body = await response.json();
    expect(body.coupon.imageUrl).toBe('https://example.com/new.jpg');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'update',
        target: `coupons/${COUPON_ID}`,
      }),
    );
  });

  it('imageUrl: null で画像を外し、省略したら変更しない', async () => {
    const cleared = await callPut({ imageUrl: null });
    expect(cleared.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenLastCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({ imageUrl: null }),
    );
    const kept = await callPut({ active: false });
    expect(kept.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenLastCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({ imageUrl: undefined }),
    );
  });

  it('認証で弾かれたら変更しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await callPut({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(401);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('存在しないクーポンは 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await callPut({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });
});
