// app/api/manifest/event/[eventId]/route.test.ts
// イベント専用 manifest: イベント名と、主催者が設定したホーム画面
// アイコン（appIconUrl）の出し分けを検証する。未設定なら既定アイコン、
// イベントが取れなくても manifest 自体は返す。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { GET } from './route';

const EVENT_ID = 'event-1';
const CUSTOM_ICON = 'https://storage.googleapis.com/bucket/events/event-1/app-icons/a.png';

function request() {
  return new Request(`http://localhost/api/manifest/event/${EVENT_ID}`);
}

async function callGet() {
  const response = await GET(request(), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/manifest/event/[eventId]', () => {
  it('アイコン未設定ならイベント名と既定アイコンを返す', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: null });
    const manifest = await callGet();
    expect(manifest.name).toBe('テスト神社｜Push-taro 初詣');
    expect(manifest.short_name).toBe('テスト神社');
    expect(manifest.icons).toEqual([
      { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ]);
  });

  it('アイコン設定済みなら icons はその画像だけを指す', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: CUSTOM_ICON });
    const manifest = await callGet();
    expect(manifest.icons).toEqual([
      { src: CUSTOM_ICON, sizes: '512x512', purpose: 'any' },
    ]);
  });

  it('イベントが取れなくても汎用名と既定アイコンで返す', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const manifest = await callGet();
    expect(manifest.name).toBe('Push-taro 初詣');
    expect(manifest.icons).toEqual([
      { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ]);
  });

  it('イベント取得が例外でも manifest 自体は返す', async () => {
    mocks.getEvent.mockRejectedValue(new Error('firestore down'));
    const manifest = await callGet();
    expect(manifest.name).toBe('Push-taro 初詣');
    expect(manifest.start_url).toBe(`/e/${EVENT_ID}`);
  });
});
