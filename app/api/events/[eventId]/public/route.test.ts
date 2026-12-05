// app/api/events/[eventId]/public/route.test.ts
// 参拝者向け公開情報に法務情報 siteLegal と SEO 設定 siteSeo が
// 含まれること。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { GET } from './route';
import {
  emptySiteLegal,
  emptySiteSeo,
  emptySiteSettings,
} from '@/lib/event-site';

const EVENT_ID = 'event-1';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    name: '森里神社 初詣',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    status: 'live',
    resetMode: 'full-daily',
    defaultLocale: 'ja',
    admissionQrEnabled: false,
    omikujiEnabled: true,
    gachaEnabled: false,
    links: [],
    siteEnabled: false,
    siteSettings: emptySiteSettings(),
  });
});

describe('GET /api/events/[eventId]/public', () => {
  it('event.siteLegal を含める（未編集は全項目 null）', async () => {
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/public`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.event.siteLegal).toEqual(emptySiteLegal());
  });

  it('event.siteEnabled を含める（特設サイト入口の表示判定）', async () => {
    const disabled = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/public`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(disabled.status).toBe(200);
    expect((await disabled.json()).event.siteEnabled).toBe(false);

    mocks.getEvent.mockResolvedValue({
      id: EVENT_ID,
      name: '森里神社 初詣',
      startDate: '2026-12-01',
      endDate: '2027-01-31',
      status: 'live',
      resetMode: 'full-daily',
      defaultLocale: 'ja',
      admissionQrEnabled: false,
      omikujiEnabled: true,
      gachaEnabled: false,
      links: [],
      siteEnabled: true,
      siteSettings: emptySiteSettings(),
    });
    const enabled = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/public`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(enabled.status).toBe(200);
    expect((await enabled.json()).event.siteEnabled).toBe(true);
  });

  it('event.siteSeo を含める（未編集は全項目 null = 自動生成）', async () => {
    const response = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/public`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.event.siteSeo).toEqual(emptySiteSeo());
  });
});
