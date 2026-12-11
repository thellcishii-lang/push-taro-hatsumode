// app/api/events/[eventId]/coupons/[couponId]/approve/route.test.ts
// 主催者による認証待ちクーポンの認証（公開）:
// - 認証待ちのクーポンだけを公開する（pendingApproval を下ろす）
// - 認証待ちでないクーポンは 409、無いクーポンは 404
// - 主催者でなければ弾く（requireEventOwner）
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getCoupon: vi.fn(),
  getExhibitor: vi.fn(),
  updateCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  getExhibitor: mocks.getExhibitor,
  isCouponPostingUnpaid: (
    settings: { mode: string },
    exhibitor: { couponPaid?: boolean },
  ) => settings.mode === 'paid' && !exhibitor.couponPaid,
  updateCoupon: mocks.updateCoupon,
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
    `http://localhost/api/events/${EVENT_ID}/coupons/${COUPON_ID}/approve`,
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
  mocks.getExhibitor.mockResolvedValue({ id: 'exhibitor-1', couponPaid: true });
  mocks.updateCoupon.mockImplementation(
    async (_eventId: string, _couponId: string, input: object) => ({
      ...PENDING_COUPON,
      ...input,
    }),
  );
});

describe('POST /api/events/[eventId]/coupons/[couponId]/approve', () => {
  it('認証待ちのクーポンを認証して公開する', async () => {
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID, {
      pendingApproval: false,
    });
    const body = await response.json();
    expect(body.coupon.pendingApproval).toBe(false);
  });

  it('課金（paid）で未入金の店舗は認証できない（409）', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      uid: 'owner-1',
      event: {
        id: EVENT_ID,
        ownerUid: 'owner-1',
        couponSettings: { enabled: true, mode: 'paid' },
      },
    });
    mocks.getExhibitor.mockResolvedValue({
      id: 'exhibitor-1',
      couponPaid: false,
    });
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(409);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('認証待ちでないクーポンは 409', async () => {
    mocks.getCoupon.mockResolvedValue({
      ...PENDING_COUPON,
      pendingApproval: false,
    });
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(409);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('無いクーポンは 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('主催者でなければ弾く', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await POST(postRequest(), params());
    expect(response.status).toBe(403);
    expect(mocks.getCoupon).not.toHaveBeenCalled();
  });
});
