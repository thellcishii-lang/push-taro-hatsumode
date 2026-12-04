// app/api/events/[eventId]/site/route.test.ts
// 特設サイト（本家）向け公開データに法務情報 siteLegal と SEO 設定
// siteSeo が含まれること。
// null の項目は未編集で、本家側が既定文面・自動生成に倒す前提の形で渡る。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listSitePages: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-site-pages', () => ({
  listSitePages: mocks.listSitePages,
}));

import { GET } from './route';
import { emptySiteSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

const legal = {
  termsText: '独自の規約',
  privacyText: null,
  faqItems: [{ q: '質問', a: '回答' }],
  tokusho: {
    businessName: '森里神社',
    representativeName: '',
    address: '',
    phone: '042-000-0000',
    email: '',
    additionalNote: null,
  },
};

const seo = {
  title: '独自のタイトル',
  description: null,
  keywords: '初詣、神社',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listSitePages.mockResolvedValue([]);
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    name: '森里神社 初詣',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    status: 'live',
    finalizedAt: null,
    defaultLocale: 'ja',
    siteEnabled: true,
    siteSettings: { ...emptySiteSettings(), legal, seo },
  });
});

describe('GET /api/events/[eventId]/site', () => {
  it('siteLegal をそのまま（null 含め）公開ペイロードに含める', async () => {
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/site`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteLegal).toEqual(legal);
  });

  it('siteSeo を保存値のまま（null は自動生成として）公開ペイロードに含める', async () => {
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/site`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSeo).toEqual(seo);
  });
});
