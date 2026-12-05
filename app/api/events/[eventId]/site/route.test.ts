// app/api/events/[eventId]/site/route.test.ts
// 特設サイト（本家）向け公開データに法務情報 siteLegal と SEO 設定
// siteSeo が含まれること。
// null の項目は未編集で、本家側が既定文面・自動生成に倒す前提の形で渡る。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listSitePages: vi.fn(),
  listThemePosts: vi.fn(),
  listPublicSocialPosts: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: { __db: true },
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-site-pages', () => ({
  listSitePages: mocks.listSitePages,
  listThemePosts: mocks.listThemePosts,
}));
vi.mock('@/lib/event-social', () => ({
  listPublicSocialPosts: mocks.listPublicSocialPosts,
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
  mocks.listThemePosts.mockResolvedValue([]);
  mocks.listPublicSocialPosts.mockResolvedValue([]);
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

function eventWithSocial(siteSettings: Record<string, unknown>) {
  return {
    id: EVENT_ID,
    name: '森里神社 初詣',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    status: 'live',
    finalizedAt: null,
    defaultLocale: 'ja',
    siteEnabled: true,
    siteSettings: { ...emptySiteSettings(), legal, seo, ...siteSettings },
  };
}

async function callGet() {
  return GET(new Request(`http://localhost/api/events/${EVENT_ID}/site`), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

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

  it('social: お題と SNS が有効なら現在の単一お題グループと SNS 投稿を返す', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({
        theme: { enabled: true, title: '今年の願いごと' },
        snsPostEnabled: true,
      }),
    );
    mocks.listThemePosts.mockResolvedValue([
      {
        id: 'tp-1',
        name: '参拝者A',
        text: '合格しますように',
        hidden: false,
        createdAt: '2027-01-01T00:00:00.000Z',
      },
    ]);
    mocks.listPublicSocialPosts.mockResolvedValue([
      {
        id: 'sp-1',
        text: '元日の様子',
        photoUrls: ['https://example.com/a.jpg'],
        status: 'queued',
        sourceThemePostId: null,
        authorName: '',
        createdAt: '2027-01-01T01:00:00.000Z',
        postedAt: null,
        postedUrl: null,
      },
    ]);
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.social).toEqual({
      themeEnabled: true,
      snsEnabled: true,
      themes: [
        {
          id: 'current',
          title: '今年の願いごと',
          posts: [
            {
              id: 'tp-1',
              name: '参拝者A',
              text: '合格しますように',
              createdAt: '2027-01-01T00:00:00.000Z',
            },
          ],
        },
      ],
      snsPosts: [
        {
          id: 'sp-1',
          text: '元日の様子',
          photoUrls: ['https://example.com/a.jpg'],
          createdAt: '2027-01-01T01:00:00.000Z',
          postedUrl: null,
        },
      ],
    });
  });

  it('social: お題が無効なら themes は空で、お題投稿を取得しない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({
        theme: { enabled: false, title: '' },
        snsPostEnabled: true,
      }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.social.themeEnabled).toBe(false);
    expect(body.social.themes).toEqual([]);
    expect(mocks.listThemePosts).not.toHaveBeenCalled();
  });

  it('social: snsPostEnabled が無効なら snsPosts は空で、SNS 投稿を取得しない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({
        theme: { enabled: true, title: 'お題' },
        snsPostEnabled: false,
      }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.social.snsEnabled).toBe(false);
    expect(body.social.snsPosts).toEqual([]);
    expect(mocks.listPublicSocialPosts).not.toHaveBeenCalled();
  });
});
