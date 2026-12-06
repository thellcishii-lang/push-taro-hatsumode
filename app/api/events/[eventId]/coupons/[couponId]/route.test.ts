// app/api/events/[eventId]/coupons/[couponId]/route.test.ts
// 主催者向けクーポン変更 API: 所有者ガードを通し、AI編集 PUT と同じ
// updateCoupon に imageUrl を含めて委譲することを検証する。
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
}));

import { PUT } from './route';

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

function putRequest(body: unknown) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/coupons/${COUPON_ID}`,
    {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer token',
        'Content-Type': 'application/json',
      },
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
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID },
  });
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
});

describe('PUT /api/events/[eventId]/coupons/[couponId]', () => {
  it('画像を設定できる', async () => {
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
  });

  it('imageUrl: null で画像を外し、省略したら変更しない', async () => {
    const cleared = await callPut({ imageUrl: null });
    expect(cleared.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenLastCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({ imageUrl: null }),
    );
    const kept = await callPut({ title: '新しいタイトル' });
    expect(kept.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenLastCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({ imageUrl: undefined }),
    );
  });

  it('存在しないクーポンは 404 で、変更しない', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await callPut({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('所有者でなければガードのエラーをそのまま返し、変更しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await callPut({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(403);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });
});
