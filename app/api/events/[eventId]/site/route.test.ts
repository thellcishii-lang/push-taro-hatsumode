// app/api/events/[eventId]/site/route.test.ts
// 特設サイト（本家）向け公開データに法務情報 siteLegal と SEO 設定
// siteSeo、出店者一覧 exhibitors、主催者 organizer が含まれること。
// null の項目は未編集で、本家側が既定文面・自動生成に倒す前提の形で渡る。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listSitePages: vi.fn(),
  listThemePosts: vi.fn(),
  listPublicSocialPosts: vi.fn(),
  listOpenChatMessages: vi.fn(),
  listExhibitors: vi.fn(),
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
vi.mock('@/lib/event-chat-store', () => ({
  listOpenChatMessages: mocks.listOpenChatMessages,
}));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
}));

import { GET } from './route';
import {
  emptySiteChatSettings,
  emptySiteSettings,
} from '@/lib/event-site';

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
  mocks.listOpenChatMessages.mockResolvedValue([]);
  mocks.listExhibitors.mockResolvedValue([]);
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

  it('organizer: 主催者項目とチャットのひとこと・アイコンをルートに含める', async () => {
    // 未設定は空文字 / null のまま渡り、本家側がイベント名などに倒す
    const defaultBody = await (await callGet()).json();
    expect(defaultBody.organizer).toEqual({
      name: '',
      profile: '',
      contact: '',
      comment: '',
      iconUrl: null,
    });

    mocks.getEvent.mockResolvedValue(
      eventWithSocial({
        organizerName: '森里神社',
        organizerProfile: '森里の鎮守です。',
        organizerContact: '042-000-0000',
        chat: {
          ...emptySiteChatSettings(),
          organizerComment: '初詣のご案内',
          organizerIconUrl: 'https://example.com/org.jpg',
        },
      }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.organizer).toEqual({
      name: '森里神社',
      profile: '森里の鎮守です。',
      contact: '042-000-0000',
      comment: '初詣のご案内',
      iconUrl: 'https://example.com/org.jpg',
    });
  });

  it('colors を保存値のまま site に含める（未設定は null）', async () => {
    // 既定（未設定）は null のまま渡り、本家側が既定の見た目に倒す
    const defaultBody = await (await callGet()).json();
    expect(defaultBody.site.colors).toBeNull();

    const colors = {
      registerButton: '#ff4500',
      pageBackground: '#fff8ee',
      themeBox: null,
      chatBox: null,
      couponButton: null,
    };
    mocks.getEvent.mockResolvedValue(eventWithSocial({ colors }));
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.site.colors).toEqual(colors);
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

  function chatSettings(partial: Record<string, boolean>) {
    return {
      ...emptySiteChatSettings(),
      enabled: true,
      displaySite: true,
      openEnabled: true,
      ...partial,
    };
  }

  it('openChat: 全体のオープンチャットが有効ならサイト全体ルームの発言を返す', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({ chat: chatSettings({}) }),
    );
    mocks.listOpenChatMessages.mockResolvedValue([
      {
        id: 'oc-2',
        roomId: 'site',
        memberId: 'm2',
        name: 'はなこ',
        text: '屋台がにぎわっています',
        imageUrl: null,
        translations: {},
        hidden: false,
        createdAt: '2027-01-01T02:00:00.000Z',
      },
      {
        id: 'oc-1',
        roomId: 'site',
        memberId: 'm1',
        name: '',
        text: 'あけましておめでとうございます',
        imageUrl: 'https://example.com/chat.jpg',
        translations: {},
        hidden: false,
        createdAt: '2027-01-01T01:00:00.000Z',
      },
    ]);
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    // memberId・hidden などは公開ペイロードに出ない。
    // 画像はアプリ側の imageUrl（単一）を photoUrls（配列）に詰める。
    expect(body.openChat).toEqual({
      enabled: true,
      messages: [
        {
          id: 'oc-2',
          name: 'はなこ',
          text: '屋台がにぎわっています',
          translations: {},
          photoUrls: [],
          createdAt: '2027-01-01T02:00:00.000Z',
        },
        {
          id: 'oc-1',
          name: '',
          text: 'あけましておめでとうございます',
          translations: {},
          photoUrls: ['https://example.com/chat.jpg'],
          createdAt: '2027-01-01T01:00:00.000Z',
        },
      ],
    });
    expect(mocks.listOpenChatMessages).toHaveBeenCalledWith(
      EVENT_ID,
      'site',
      { limit: 50 },
    );
  });

  it('openChat: オープンチャット機能がオフなら enabled=false で発言を取得しない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({ chat: chatSettings({ openEnabled: false }) }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.openChat).toEqual({ enabled: false, messages: [] });
    expect(mocks.listOpenChatMessages).not.toHaveBeenCalled();
  });

  it('openChat: チャットのマスターがオフなら enabled=false で発言を取得しない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({ chat: chatSettings({ enabled: false }) }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.openChat).toEqual({ enabled: false, messages: [] });
    expect(mocks.listOpenChatMessages).not.toHaveBeenCalled();
  });

  it('openChat: 特設サイト表示がオフなら enabled=false で発言を取得しない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSocial({ chat: chatSettings({ displaySite: false }) }),
    );
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.openChat).toEqual({ enabled: false, messages: [] });
    expect(mocks.listOpenChatMessages).not.toHaveBeenCalled();
  });

  function exhibitor(overrides: Record<string, unknown>) {
    return {
      id: 'ex-1',
      kind: 'shop',
      name: 'お店',
      description: '紹介文',
      chatComment: '',
      imageUrl: null,
      email: 'shop@example.com',
      hasAccessCode: true,
      lang: 'ja',
      billingSuspended: false,
      ...overrides,
    };
  }

  it('exhibitors: 出店（shop）を公開項目だけでペイロードのルートに含める', async () => {
    mocks.listExhibitors.mockResolvedValue([
      exhibitor({
        id: 'ex-1',
        name: '甘酒茶屋',
        imageUrl: 'https://example.com/shop1.jpg',
        chatComment: '甘酒あります',
      }),
      exhibitor({ id: 'ex-2', name: '焼きそば一番', chatComment: '' }),
    ]);
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    // 形は { id, name, imageUrl, chatComment } のみ。
    // email・hasAccessCode・description など非公開／不要な項目は出ない
    // （toEqual の完全一致で漏れも検証する）。並びは listExhibitors の順。
    expect(body.exhibitors).toEqual([
      {
        id: 'ex-1',
        name: '甘酒茶屋',
        imageUrl: 'https://example.com/shop1.jpg',
        chatComment: '甘酒あります',
      },
      { id: 'ex-2', name: '焼きそば一番', imageUrl: null, chatComment: '' },
    ]);
    expect(mocks.listExhibitors).toHaveBeenCalledWith(EVENT_ID);
  });

  it('exhibitors: 広告主（advertiser）と掲載停止中のお店は含めない', async () => {
    mocks.listExhibitors.mockResolvedValue([
      exhibitor({ id: 'ex-1', name: '通常のお店' }),
      exhibitor({ id: 'ex-2', name: '広告主', kind: 'advertiser' }),
      exhibitor({ id: 'ex-3', name: '停止中のお店', billingSuspended: true }),
    ]);
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitors).toEqual([
      { id: 'ex-1', name: '通常のお店', imageUrl: null, chatComment: '' },
    ]);
  });

  it('exhibitors: 出店者がいなければ空配列', async () => {
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitors).toEqual([]);
  });
});
