// app/api/events/[eventId]/notifications/off/route.test.ts
// 通知オフ API の検証: 認証必須、オフでトークンが空になり
// pushOptOut が立つこと。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  subscribers: new Map<string, Record<string, unknown>>(),
  verifyIdToken: vi.fn(),
  getEvent: vi.fn(),
  unsubscribeFromTopic: vi.fn(async (_tokens: string[], _topic: string) => ({})),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: (_name: string) => ({
      doc: (_eventId: string) => ({
        collection: (_sub: string) => ({
          doc: (id: string) => ({
            get: async () => {
              const data = mocks.subscribers.get(id);
              return { exists: Boolean(data), id, data: () => data };
            },
            update: async (patch: Record<string, unknown>) => {
              const current = mocks.subscribers.get(id);
              if (current) Object.assign(current, patch);
            },
            set: async (
              data: Record<string, unknown>,
              options?: { merge?: boolean },
            ) => {
              const current = options?.merge
                ? mocks.subscribers.get(id)
                : undefined;
              mocks.subscribers.set(id, { ...current, ...data });
            },
          }),
        }),
      }),
    }),
  },
  messaging: {
    subscribeToTopic: vi.fn(async () => ({})),
    unsubscribeFromTopic: mocks.unsubscribeFromTopic,
  },
  authAdmin: { verifyIdToken: mocks.verifyIdToken },
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => null },
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

const { POST } = await import('./route');
const { memberIdForDevice } = await import('@/lib/event-coupon');

const EVENT_ID = 'event-1';
const MEMBER_ID = memberIdForDevice('device-1');

function request(token?: string) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/notifications/off`,
    {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    },
  );
}

function params(eventId: string = EVENT_ID) {
  return { params: Promise.resolve({ eventId }) };
}

beforeEach(() => {
  mocks.subscribers.clear();
  mocks.verifyIdToken.mockReset();
  mocks.verifyIdToken.mockResolvedValue({ uid: 'device-1' });
  mocks.getEvent.mockReset();
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    status: 'live',
    defaultLocale: 'ja',
  });
  mocks.unsubscribeFromTopic.mockClear();
});

describe('通知オフ API', () => {
  it('認証が無ければ 401', async () => {
    const res = await POST(request(), params());
    expect(res.status).toBe(401);
  });

  it('オフにするとトークンが空になり pushOptOut が立つ', async () => {
    mocks.subscribers.set(MEMBER_ID, {
      memberId: MEMBER_ID,
      fcmToken: 'token-1',
      fcmTokens: ['token-1'],
      lang: 'ja',
    });
    const res = await POST(request('valid-token'), params());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, pushEnabled: false });
    expect(mocks.unsubscribeFromTopic).toHaveBeenCalled();
    expect(mocks.subscribers.get(MEMBER_ID)?.fcmTokens).toEqual([]);
    expect(mocks.subscribers.get(MEMBER_ID)?.pushOptOut).toBe(true);
  });

  it('イベントが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const res = await POST(request('valid-token'), params());
    expect(res.status).toBe(404);
  });
});
