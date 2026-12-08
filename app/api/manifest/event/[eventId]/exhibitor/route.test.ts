// app/api/manifest/event/[eventId]/exhibitor/route.test.ts
// 出店者画面専用 manifest: start_url が消込画面になり、アイコンが
// 参拝者向けと同じ規則（設定があればその画像、無ければ既定）で
// 出ることを検証する。本体の組み立ては lib/event-manifest.ts。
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

async function callGet() {
  const response = await GET(
    new Request(`http://localhost/api/manifest/event/${EVENT_ID}/exhibitor`),
    { params: Promise.resolve({ eventId: EVENT_ID }) },
  );
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/manifest/event/[eventId]/exhibitor', () => {
  it('アイコン設定済みなら、その画像と消込画面の start_url を返す', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: CUSTOM_ICON });
    const manifest = await callGet();
    expect(manifest.name).toBe('テスト神社｜出店者画面');
    expect(manifest.start_url).toBe(`/e/${EVENT_ID}/redeem`);
    expect(manifest.icons).toEqual([
      { src: CUSTOM_ICON, sizes: '512x512', purpose: 'any' },
    ]);
  });

  it('アイコン未設定なら既定アイコンを返す', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: null });
    const manifest = await callGet();
    expect(manifest.icons).toEqual([
      { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ]);
  });
});
