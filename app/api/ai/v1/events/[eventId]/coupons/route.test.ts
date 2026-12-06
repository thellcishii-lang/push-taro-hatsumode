// app/api/ai/v1/events/[eventId]/coupons/route.test.ts
// AI編集のクーポン取得・作成 API:
// - 一覧には imageUrl がそのまま入る
// - 作成では imageUrl を createCoupon に渡す（省略時は undefined）
// - 認証で弾かれたら作成しない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  createCoupon: vi.fn(),
  listCoupons: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  createCoupon: mocks.createCoupon,
  listCoupons: mocks.listCoupons,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, POST } from './route';

const EVENT_ID = 'event-1';

const COUPON = {
  id: 'coupon-1',
  exhibitorId: 'exhibitor-1',
  exhibitorName: 'test 屋台',
  title: 'りんご飴',
  description: '',
  titleI18n: {},
  descriptionI18n: {},
  keywords: [],
  active: true,
  imageUrl: 'https://example.com/apple.jpg',
};

function getRequest() {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/coupons`, {
    headers: { 'X-AI-Key': 'secret' },
  });
}

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/coupons`, {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const params = () => ({ params: Promise.resolve({ eventId: EVENT_ID }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.listCoupons.mockResolvedValue([COUPON]);
  mocks.createCoupon.mockResolvedValue(COUPON);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/events/[eventId]/coupons', () => {
  it('一覧に imageUrl が入る', async () => {
    const response = await GET(getRequest(), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coupons).toHaveLength(1);
    expect(body.coupons[0].imageUrl).toBe('https://example.com/apple.jpg');
  });
});

describe('POST /api/ai/v1/events/[eventId]/coupons', () => {
  it('imageUrl を付けて作成できる', async () => {
    const response = await POST(
      postRequest({
        exhibitorId: 'exhibitor-1',
        title: 'りんご飴',
        imageUrl: 'https://example.com/apple.jpg',
      }),
      params(),
    );
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ imageUrl: 'https://example.com/apple.jpg' }),
    );
    const body = await response.json();
    expect(body.coupon.imageUrl).toBe('https://example.com/apple.jpg');
  });

  it('imageUrl を省略したら undefined で委譲する（画像なし）', async () => {
    const response = await POST(
      postRequest({ exhibitorId: 'exhibitor-1', title: 'りんご飴' }),
      params(),
    );
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ imageUrl: undefined }),
    );
  });

  it('認証で弾かれたら作成しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(
      postRequest({
        exhibitorId: 'exhibitor-1',
        title: 'りんご飴',
        imageUrl: 'https://example.com/apple.jpg',
      }),
      params(),
    );
    expect(response.status).toBe(401);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });
});
