// app/api/events/[eventId]/exhibitors/[exhibitorId]/route.test.ts
// 出店者ページ（公開）の GET が、お店の基本情報に紹介セクション
// （introSections）を含めて返すこと。クーポン・チャットの出し分けは
// 既存の lib に委ね、ここではモックで最小限にする。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getExhibitor: vi.fn(),
  getEvent: vi.fn(),
}));

vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  listCoupons: vi.fn().mockResolvedValue([]),
  visibleCatalogCoupons: () => [],
}));
vi.mock('@/lib/event-ads', () => ({
  isAdsOptionEnabledForEvent: vi.fn().mockResolvedValue(false),
  listAdLinkedCouponIds: vi.fn().mockResolvedValue(new Set<string>()),
  listPublishedAdCouponIds: vi.fn().mockResolvedValue(new Set<string>()),
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-site', () => ({
  appChatVisible: () => false,
}));
vi.mock('@/lib/event-chat', () => ({
  shopChatAvailable: () => false,
  shopOpenChatAvailable: () => false,
}));
vi.mock('@/lib/event-chat-store', () => ({
  getExhibitorChatActive: vi.fn().mockResolvedValue(false),
}));

import { GET } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const INTRO_SECTIONS = [
  { imageUrl: 'https://example.com/1.jpg', text: '一段目' },
  { imageUrl: null, text: '二段目' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getExhibitor.mockResolvedValue({
    id: EXHIBITOR_ID,
    kind: 'shop',
    name: 'test 屋台',
    description: '紹介文',
    imageUrl: null,
    introSections: INTRO_SECTIONS,
    pageStyle: 'lp',
    lpPage: {
      catchCopy: '焼きたて熱々',
      shop: {
        sellingPoints: [],
        menuItems: [
          { name: 'たこ焼き8個', description: '', price: 600, couponPrice: 500, imageUrl: null, badge: '' },
        ],
        story: null,
        galleryImages: [],
        shopInfo: { hours: '9:00〜17:00', location: '境内', access: '', payment: '', period: '' },
      },
      advertiser: null,
    },
    billingSuspended: false,
  });
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    defaultLocale: 'ja',
    siteSettings: { chat: null },
  });
});

describe('GET /api/events/[eventId]/exhibitors/[exhibitorId]', () => {
  it('紹介セクションを含めて返す', async () => {
    const response = await GET(
      new Request(
        `http://localhost/api/events/${EVENT_ID}/exhibitors/${EXHIBITOR_ID}`,
      ),
      {
        params: Promise.resolve({
          eventId: EVENT_ID,
          exhibitorId: EXHIBITOR_ID,
        }),
      },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitor.introSections).toEqual(INTRO_SECTIONS);
    // LP風ページの形とスロットも公開ペイロードに入る
    expect(body.exhibitor.pageStyle).toBe('lp');
    expect(body.exhibitor.lpPage.catchCopy).toBe('焼きたて熱々');
    expect(body.exhibitor.lpPage.shop.menuItems[0].price).toBe(600);
    // 非公開項目は出ない
    expect(body.exhibitor).not.toHaveProperty('email');
    expect(body.exhibitor).not.toHaveProperty('accessCode');
  });

  it('存在しないお店は 404', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const response = await GET(
      new Request(
        `http://localhost/api/events/${EVENT_ID}/exhibitors/${EXHIBITOR_ID}`,
      ),
      {
        params: Promise.resolve({
          eventId: EVENT_ID,
          exhibitorId: EXHIBITOR_ID,
        }),
      },
    );
    expect(response.status).toBe(404);
  });
});
