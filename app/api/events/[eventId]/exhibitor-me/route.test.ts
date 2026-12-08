// app/api/events/[eventId]/exhibitor-me/route.test.ts
// GET が出店者本人に加えて、特設サイトの有効状態（siteEnabled）を
// 返すこと（消込画面の特設サイト入口の表示判定に使う）と、
// PATCH で紹介セクション（最大2段）を保存できること。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRequestAuth: vi.fn(),
  getExhibitor: vi.fn(),
  getEvent: vi.fn(),
  updateExhibitorIntroSections: vi.fn(),
  updateExhibitorChatIconUrl: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getRequestAuth: mocks.getRequestAuth,
}));

vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  normalizeExhibitorProfileInput: vi.fn(),
  normalizeIntroSectionsInput: (input: unknown) => {
    if (!Array.isArray(input)) throw new Error('紹介セクションの形式が不正です');
    if (input.length > 2) throw new Error('紹介セクションは2段までです');
    return input;
  },
  updateExhibitorIntroSections: mocks.updateExhibitorIntroSections,
  normalizeExhibitorChatComment: (input: unknown) => String(input ?? ''),
  updateExhibitorChatComment: vi.fn(),
  normalizeExhibitorChatIconUrl: (input: unknown) => {
    if (input === undefined || input === null || input === '') return null;
    if (typeof input !== 'string' || !input.startsWith('https://')) {
      throw new Error('アイコン画像の形式が不正です');
    }
    return input;
  },
  updateExhibitorChatIconUrl: mocks.updateExhibitorChatIconUrl,
  updateExhibitorLanguage: vi.fn(),
  updateExhibitorProfile: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { GET, PATCH } from './route';

const EVENT_ID = 'event-1';

function request() {
  return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitor-me`, {
    headers: { Authorization: 'Bearer fake-token' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRequestAuth.mockResolvedValue({
    uid: 'uid-1',
    exhibitor: { eventId: EVENT_ID, exhibitorId: 'ex-1' },
  });
  mocks.getExhibitor.mockResolvedValue({ id: 'ex-1', name: 'テスト屋台' });
  mocks.getEvent.mockResolvedValue({ id: EVENT_ID, siteEnabled: true });
});

describe('GET /api/events/[eventId]/exhibitor-me', () => {
  it('siteEnabled を含める（有効なイベント）', async () => {
    const response = await GET(request(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.exhibitor.id).toBe('ex-1');
    expect(body.siteEnabled).toBe(true);
  });

  it('siteEnabled を含める（無効なイベント）', async () => {
    mocks.getEvent.mockResolvedValue({ id: EVENT_ID, siteEnabled: false });
    const response = await GET(request(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).siteEnabled).toBe(false);
  });

  it('未認証なら 401 で siteEnabled は返らない', async () => {
    mocks.getRequestAuth.mockResolvedValue(null);
    const response = await GET(request(), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect((await response.json()).siteEnabled).toBeUndefined();
  });
});

describe('PATCH /api/events/[eventId]/exhibitor-me（紹介セクション）', () => {
  function patchRequest(body: unknown) {
    return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitor-me`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer fake-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  it('introSections を保存し、応答の exhibitor に含める', async () => {
    const sections = [
      { imageUrl: 'https://example.com/1.jpg', text: '一段目' },
      { imageUrl: null, text: '二段目' },
    ];
    const response = await PATCH(patchRequest({ introSections: sections }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorIntroSections).toHaveBeenCalledWith(
      EVENT_ID,
      'ex-1',
      sections,
    );
    expect((await response.json()).exhibitor.introSections).toEqual(sections);
  });

  it('3段以上は 400 で保存しない', async () => {
    const sections = [
      { imageUrl: null, text: 'a' },
      { imageUrl: null, text: 'b' },
      { imageUrl: null, text: 'c' },
    ];
    const response = await PATCH(patchRequest({ introSections: sections }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorIntroSections).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/events/[eventId]/exhibitor-me（チャットアイコン）', () => {
  function patchRequest(body: unknown) {
    return new Request(`http://localhost/api/events/${EVENT_ID}/exhibitor-me`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer <redacted>',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  it('chatIconUrl を保存し、応答の exhibitor に含める', async () => {
    const response = await PATCH(
      patchRequest({ chatIconUrl: 'https://example.com/shop-icon.jpg' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorChatIconUrl).toHaveBeenCalledWith(
      EVENT_ID,
      'ex-1',
      'https://example.com/shop-icon.jpg',
    );
    expect((await response.json()).exhibitor.chatIconUrl).toBe(
      'https://example.com/shop-icon.jpg',
    );
  });

  it('chatIconUrl: null でアイコンを解除できる', async () => {
    const response = await PATCH(patchRequest({ chatIconUrl: null }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorChatIconUrl).toHaveBeenCalledWith(
      EVENT_ID,
      'ex-1',
      null,
    );
  });

  it('https でない URL は 400 で保存しない', async () => {
    const response = await PATCH(
      patchRequest({ chatIconUrl: 'http://example.com/shop-icon.jpg' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorChatIconUrl).not.toHaveBeenCalled();
  });
});
