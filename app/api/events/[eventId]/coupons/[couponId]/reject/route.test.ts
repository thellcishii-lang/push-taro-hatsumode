// app/api/events/[eventId]/coupons/[couponId]/reject/route.test.ts
// 主催者による認証待ちクーポンの却下（投稿の削除）:
// - 認証待ちのクーポンだけを削除する
// - 認証待ちでないクーポンは 409、無いクーポンは 404
// - 取得記録が残っているクーポンは deleteCoupon の鉄則で 409
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  deleteCoupon: mocks.deleteCoupon,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

const PENDING_COUPON = {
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
  pendingApproval: true,
};

function postRequest() {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/coupons/${COUPON_ID}/reject`,
    { method: 'POST' },
  );
}

const params = () => ({
  params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.getCoupon.mockResolvedValue(PENDING_COUPON);
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: PENDING_COUPON });
});

describe('POST /api/events/[eventId]/coupons/[couponId]/reject', () => {
  it('認証待ちのクーポンを却下（削除）する', async () => {
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
  });

  it('認証待ちでないクーポンは 409 で、削除しない', async () => {
    mocks.getCoupon.mockResolvedValue({
      ...PENDING_COUPON,
      pendingApproval: false,
    });
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(409);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('無いクーポンは 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('取得記録が残っているクーポンは 409', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: PENDING_COUPON,
      claimedCount: 2,
      redeemedCount: 0,
    });
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(409);
  });
});
