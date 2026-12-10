// app/api/events/[eventId]/exhibitor-coupons/[couponId]/route.test.ts
// 出店者本人による自社クーポンの編集（PATCH）・削除（DELETE）API:
// - 編集はタイトル・説明・キーワード・画像の全項目が対象
//   （従来の画像だけの変更もそのまま通る）
// - 他社のクーポンは 404（存在を隠す）
// - 未認証・別イベントの出店者は弾く
// - imageUrl の検証（https 必須）は updateCoupon 側のエラーを 400 で返す
// - 削除は取得記録が残っているクーポンを 409 で断る
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRequestAuth: vi.fn(),
  getExhibitor: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getRequestAuth: mocks.getRequestAuth,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
  deleteCoupon: mocks.deleteCoupon,
}));

import { DELETE, PATCH } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

const OWN_COUPON = {
  id: COUPON_ID,
  exhibitorId: 'exhibitor-1',
  exhibitorName: '自社',
  title: 'クーポン',
  description: '',
  titleI18n: {},
  descriptionI18n: {},
  keywords: [],
  active: true,
  imageUrl: null,
};

function patchRequest(body: unknown) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/exhibitor-coupons/${COUPON_ID}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );
}

function callPatch(body: unknown, couponId = COUPON_ID) {
  return PATCH(patchRequest(body), {
    params: Promise.resolve({ eventId: EVENT_ID, couponId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRequestAuth.mockResolvedValue({
    exhibitor: { eventId: EVENT_ID, exhibitorId: 'exhibitor-1' },
  });
  mocks.getExhibitor.mockResolvedValue({ id: 'exhibitor-1', name: '自社' });
  mocks.getCoupon.mockResolvedValue(OWN_COUPON);
  mocks.updateCoupon.mockImplementation(
    async (_eventId: string, _couponId: string, input: { imageUrl?: string | null }) => ({
      ...OWN_COUPON,
      imageUrl: input.imageUrl ?? null,
    }),
  );
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: OWN_COUPON });
});

describe('PATCH /api/events/[eventId]/exhibitor-coupons/[couponId]', () => {
  it('自社クーポンの画像を設定できる', async () => {
    const response = await callPatch({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID, {
      imageUrl: 'https://example.com/new.jpg',
    });
    const body = await response.json();
    expect(body.coupon.imageUrl).toBe('https://example.com/new.jpg');
  });

  it('imageUrl: null で画像を外せる', async () => {
    const response = await callPatch({ imageUrl: null });
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID, {
      imageUrl: null,
    });
    const body = await response.json();
    expect(body.coupon.imageUrl).toBeNull();
  });

  it('他社のクーポンは 404 で、変更しない', async () => {
    mocks.getCoupon.mockResolvedValue({
      ...OWN_COUPON,
      id: 'coupon-2',
      exhibitorId: 'exhibitor-2',
    });
    const response = await callPatch(
      { imageUrl: 'https://example.com/new.jpg' },
      'coupon-2',
    );
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('未認証は 401 で、変更しない', async () => {
    mocks.getRequestAuth.mockResolvedValue(null);
    const response = await callPatch({
      imageUrl: 'https://example.com/new.jpg',
    });
    expect(response.status).toBe(401);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('imageUrl が無い・型が違うリクエストは 400', async () => {
    const response = await callPatch({});
    expect(response.status).toBe(400);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('https でない URL は updateCoupon の検証エラーを 400 で返す', async () => {
    mocks.updateCoupon.mockRejectedValue(
      new Error('クーポン画像のURLは https:// で始まるものを入力してください'),
    );
    const response = await callPatch({ imageUrl: 'http://example.com/x.jpg' });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('https://');
  });

  it('タイトル・説明・キーワードも変更できる（全項目の編集）', async () => {
    mocks.updateCoupon.mockImplementation(
      async (_eventId: string, _couponId: string, input: object) => ({
        ...OWN_COUPON,
        ...input,
      }),
    );
    const response = await callPatch({
      title: '焼きそば',
      description: '屋台の味',
      keywords: ['食事'],
    });
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({
        title: '焼きそば',
        description: '屋台の味',
        keywords: ['食事'],
      }),
    );
  });
});

describe('DELETE /api/events/[eventId]/exhibitor-coupons/[couponId]', () => {
  function callDelete(couponId = COUPON_ID) {
    return DELETE(
      new Request(
        `http://localhost/api/events/${EVENT_ID}/exhibitor-coupons/${couponId}`,
        { method: 'DELETE', headers: { Authorization: 'Bearer token' } },
      ),
      { params: Promise.resolve({ eventId: EVENT_ID, couponId }) },
    );
  }

  it('取得記録が無ければ自社クーポンを削除できる', async () => {
    const response = await callDelete();
    expect(response.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
  });

  it('取得記録が残っているクーポンは 409 で断る', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: OWN_COUPON,
      claimedCount: 3,
      redeemedCount: 1,
    });
    const response = await callDelete();
    expect(response.status).toBe(409);
  });

  it('他社のクーポンは 404 で、削除しない', async () => {
    mocks.getCoupon.mockResolvedValue({
      ...OWN_COUPON,
      id: 'coupon-2',
      exhibitorId: 'exhibitor-2',
    });
    const response = await callDelete('coupon-2');
    expect(response.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });
});
