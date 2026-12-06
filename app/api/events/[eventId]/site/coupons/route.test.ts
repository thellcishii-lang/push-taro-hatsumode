// app/api/events/[eventId]/site/coupons/route.test.ts
// 特設サイト向けクーポン一覧: クーポン画像の URL がそのまま返ること
// （未設定は null）と、特設サイトが無効なイベントでは 404 になる
// ことを検証する。可視判定そのものは coupons/public と共通の lib を
// 使うため、ここでは画像の受け渡しに絞る。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listCoupons: vi.fn(),
  listExhibitors: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    listCoupons: mocks.listCoupons,
    listExhibitors: mocks.listExhibitors,
  };
});

vi.mock('@/lib/event-ads', () => ({
  listAdLinkedCouponIds: async () => new Set<string>(),
  listPublishedAdCouponIds: async () => new Set<string>(),
  isAdsOptionEnabledForEvent: async () => true,
}));

import { GET } from './route';

function request() {
  return new Request('http://localhost/api/events/event-1/site/coupons');
}

function params() {
  return { params: Promise.resolve({ eventId: 'event-1' }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue({
    id: 'event-1',
    defaultLocale: 'ja',
    siteEnabled: true,
  });
  mocks.listCoupons.mockResolvedValue([
    {
      id: 'c1',
      exhibitorId: 'shop-1',
      exhibitorName: '出店者A',
      title: 'クーポンc1',
      description: '',
      titleI18n: {},
      descriptionI18n: {},
      keywords: [],
      active: true,
      imageUrl: 'https://example.com/c1.jpg',
    },
    {
      id: 'c2',
      exhibitorId: 'shop-1',
      exhibitorName: '出店者A',
      title: 'クーポンc2',
      description: '',
      titleI18n: {},
      descriptionI18n: {},
      keywords: [],
      active: true,
      imageUrl: null,
    },
  ]);
  mocks.listExhibitors.mockResolvedValue([
    { id: 'shop-1', billingSuspended: false },
  ]);
});

describe('GET /api/events/[eventId]/site/coupons', () => {
  it('クーポン画像の URL がそのまま返る（未設定は null）', async () => {
    const res = await GET(request(), params());
    expect(res.status).toBe(200);
    const body = await res.json();
    const byId = new Map(
      body.coupons.map((c: { id: string; imageUrl: string | null }) => [
        c.id,
        c.imageUrl,
      ]),
    );
    expect(byId.get('c1')).toBe('https://example.com/c1.jpg');
    expect(byId.get('c2')).toBeNull();
  });

  it('特設サイトが無効なイベントでは 404', async () => {
    mocks.getEvent.mockResolvedValue({
      id: 'event-1',
      defaultLocale: 'ja',
      siteEnabled: false,
    });
    const res = await GET(request(), params());
    expect(res.status).toBe(404);
  });
});
