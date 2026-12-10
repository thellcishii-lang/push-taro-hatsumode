// app/api/ai/v1/me/coupons/[couponId]/route.test.ts
// 出店者・広告主の自分専用キーのクーポン API（変更・削除）:
// - 対象は自分のクーポンだけ。他社のクーポンは存在を隠して 404 に
//   し、変更・削除には一切触れない
// - 変更できるのはタイトル・説明・キーワード・画像だけ。公開状態と
//   認証待ち状態は主催者の担当で、変えない（公開中は公開中のまま、
//   認証待ちは認証待ちのまま）
// - imageUrl は null で画像を外し、省略すれば変更しない
// - 削除は取得記録が残っているクーポンを 409 で断る（lib の鉄則）
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    getCoupon: mocks.getCoupon,
    updateCoupon: mocks.updateCoupon,
    deleteCoupon: mocks.deleteCoupon,
  };
});

import { DELETE, PUT } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR = {
  id: 'exhibitor-1',
  kind: 'shop',
  name: 'test 屋台',
  couponPaid: false,
};

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coupon-1',
    exhibitorId: EXHIBITOR.id,
    exhibitorName: EXHIBITOR.name,
    title: 'りんご飴',
    description: '',
    titleI18n: {},
    descriptionI18n: {},
    keywords: [],
    active: true,
    imageUrl: null,
    pendingApproval: false,
    ...overrides,
  };
}

function putRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/coupons/coupon-1', {
    method: 'PUT',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function deleteRequest() {
  return new Request('http://localhost/api/ai/v1/me/coupons/coupon-1', {
    method: 'DELETE',
    headers: { 'X-AI-Key': 'secret' },
  });
}

const params = (couponId = 'coupon-1') => ({
  params: Promise.resolve({ couponId }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorAiKey.mockResolvedValue({
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: { id: EVENT_ID },
    exhibitor: EXHIBITOR,
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.getCoupon.mockResolvedValue(coupon());
  mocks.updateCoupon.mockImplementation(
    async (_eventId: string, _couponId: string, input: Record<string, unknown>) => ({
      ...coupon(),
      ...input,
    }),
  );
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: coupon() });
});

describe('PUT /api/ai/v1/me/coupons/[couponId]', () => {
  it('自分のクーポンを変更でき、公開中のものは公開中のまま', async () => {
    const response = await PUT(putRequest({ title: '焼きりんご飴' }), params());
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
      expect.objectContaining({ title: '焼きりんご飴' }),
    );
    const body = await response.json();
    expect(body.coupon.title).toBe('焼きりんご飴');
    expect(body.coupon.pendingApproval).toBe(false);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ keyId: 'exkey_1', action: 'update' }),
    );
  });

  it('認証待ちのクーポンを変更しても認証待ちのまま', async () => {
    mocks.getCoupon.mockResolvedValue(coupon({ pendingApproval: true }));
    mocks.updateCoupon.mockImplementation(
      async (
        _eventId: string,
        _couponId: string,
        input: Record<string, unknown>,
      ) => ({ ...coupon({ pendingApproval: true }), ...input }),
    );
    const response = await PUT(putRequest({ description: '説明' }), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coupon.pendingApproval).toBe(true);
  });

  it('imageUrl にアップロード済み URL を設定でき、null で外せる', async () => {
    const uploadedUrl =
      'https://storage.googleapis.com/test-bucket/events/event-1/ai-uploads/abc.png';
    const setResponse = await PUT(
      putRequest({ imageUrl: uploadedUrl }),
      params(),
    );
    expect(setResponse.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
      expect.objectContaining({ imageUrl: uploadedUrl }),
    );

    const clearResponse = await PUT(putRequest({ imageUrl: null }), params());
    expect(clearResponse.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
      expect.objectContaining({ imageUrl: null }),
    );
  });

  it('変更項目が無ければ 400', async () => {
    const response = await PUT(putRequest({}), params());
    expect(response.status).toBe(400);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('他社のクーポンは 404 で、変更しない', async () => {
    mocks.getCoupon.mockResolvedValue(
      coupon({ exhibitorId: 'exhibitor-2' }),
    );
    const response = await PUT(putRequest({ title: '乗っ取り' }), params());
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('存在しないクーポンは 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await PUT(putRequest({ title: 'x' }), params('nope'));
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('キーが不正ならガードの 401 をそのまま返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue({
      error: NextResponse.json(
        { error: 'キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const response = await PUT(putRequest({ title: 'x' }), params());
    expect(response.status).toBe(401);
    expect(mocks.getCoupon).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/ai/v1/me/coupons/[couponId]', () => {
  it('自分のクーポンを削除できる', async () => {
    const response = await DELETE(deleteRequest(), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, 'coupon-1');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ keyId: 'exkey_1', action: 'delete' }),
    );
  });

  it('取得記録が残っているクーポンは 409 で削除できない', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: coupon(),
      claimedCount: 3,
      redeemedCount: 1,
    });
    const response = await DELETE(deleteRequest(), params());
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('取得3件');
  });

  it('他社のクーポンは 404 で、削除には触れない', async () => {
    mocks.getCoupon.mockResolvedValue(
      coupon({ exhibitorId: 'exhibitor-2' }),
    );
    const response = await DELETE(deleteRequest(), params());
    expect(response.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });
});
