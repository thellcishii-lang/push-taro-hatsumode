// lib/event-manifest.test.ts
// 入り口ごとの manifest 組み立て: start_url / 名前は入り口ごとに
// 違うが、アイコンは3入り口とも「主催者設定があればその画像、
// 無ければ既定アイコン」で揃うことを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
}));

vi.mock('./event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { buildEventManifest } from './event-manifest';

const EVENT_ID = 'event-1';
const CUSTOM_ICON = 'https://storage.googleapis.com/bucket/events/event-1/app-icons/a.png';
const DEFAULT_ICONS = [
  { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildEventManifest', () => {
  it('参拝者: start_url は参拝者ページ、名前はイベント名｜Push-taro 初詣', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: null });
    const manifest = await buildEventManifest(EVENT_ID, 'visitor');
    expect(manifest.name).toBe('テスト神社｜Push-taro 初詣');
    expect(manifest.start_url).toBe(`/e/${EVENT_ID}`);
    expect(manifest.scope).toBe(`/e/${EVENT_ID}`);
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });

  it('出店者: start_url は消込画面、名前はイベント名｜出店者画面', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: null });
    const manifest = await buildEventManifest(EVENT_ID, 'exhibitor');
    expect(manifest.name).toBe('テスト神社｜出店者画面');
    expect(manifest.start_url).toBe(`/e/${EVENT_ID}/redeem`);
    expect(manifest.scope).toBe(`/e/${EVENT_ID}/redeem`);
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });

  it('主催者: start_url は管理画面トップ、名前はイベント名｜管理画面', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: null });
    const manifest = await buildEventManifest(EVENT_ID, 'admin');
    expect(manifest.name).toBe('テスト神社｜管理画面');
    expect(manifest.start_url).toBe(`/event-admin/${EVENT_ID}`);
    expect(manifest.scope).toBe(`/event-admin/${EVENT_ID}`);
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });

  it('アイコン設定済みなら、3入り口とも icons はその画像だけを指す', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テスト神社', appIconUrl: CUSTOM_ICON });
    for (const variant of ['visitor', 'exhibitor', 'admin'] as const) {
      const manifest = await buildEventManifest(EVENT_ID, variant);
      expect(manifest.icons).toEqual([
        { src: CUSTOM_ICON, sizes: '512x512', purpose: 'any' },
      ]);
    }
  });

  it('イベントが取れなくても汎用名と既定アイコンで返す', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const exhibitor = await buildEventManifest(EVENT_ID, 'exhibitor');
    expect(exhibitor.name).toBe('出店者画面');
    expect(exhibitor.short_name).toBe('出店者');
    expect(exhibitor.icons).toEqual(DEFAULT_ICONS);
    const admin = await buildEventManifest(EVENT_ID, 'admin');
    expect(admin.name).toBe('管理画面');
    expect(admin.icons).toEqual(DEFAULT_ICONS);
  });

  it('イベント取得が例外でも manifest 自体は返す', async () => {
    mocks.getEvent.mockRejectedValue(new Error('firestore down'));
    const manifest = await buildEventManifest(EVENT_ID, 'admin');
    expect(manifest.start_url).toBe(`/event-admin/${EVENT_ID}`);
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });
});
