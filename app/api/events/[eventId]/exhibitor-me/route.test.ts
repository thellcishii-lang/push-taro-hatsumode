// app/api/events/[eventId]/exhibitor-me/route.test.ts
// GET が出店者本人に加えて、特設サイトの有効状態（siteEnabled）を
// 返すこと（消込画面の特設サイト入口の表示判定に使う）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRequestAuth: vi.fn(),
  getExhibitor: vi.fn(),
  getEvent: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getRequestAuth: mocks.getRequestAuth,
}));

vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  normalizeExhibitorProfileInput: vi.fn(),
  updateExhibitorLanguage: vi.fn(),
  updateExhibitorProfile: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { GET } from './route';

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
