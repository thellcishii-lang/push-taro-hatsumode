// app/api/events/[eventId]/site-seo/route.test.ts
// SEO 設定の個別保存 API:
// - GET は保存値（未編集は null）と自動生成の既定値（defaults）を返す
// - PUT は seo だけを差し替えて保存し、保存後の seo と defaults を返す
// - 上限を超える項目は 400 で保存しない
// - 認証ガードで弾かれたらそのまま返し、保存しない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  updateEvent: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));

import { GET, PUT } from './route';
import {
  defaultSiteSeo,
  emptySiteSeo,
  emptySiteSettings,
} from '@/lib/event-site';

const EVENT_ID = 'event-1';

const EVENT_DATA = {
  name: '森里神社 初詣',
  startDate: '2026-12-01',
  endDate: '2027-01-31',
  mapAddress: '埼玉県飯能市中藤下郷23-21',
};

function guardOk() {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: {
      id: EVENT_ID,
      name: EVENT_DATA.name,
      startDate: EVENT_DATA.startDate,
      endDate: EVENT_DATA.endDate,
      siteEnabled: true,
      siteSettings: {
        ...emptySiteSettings(),
        mapAddress: EVENT_DATA.mapAddress,
      },
    },
  });
}

function putRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/site-seo`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function getRequest() {
  return new Request(`http://localhost/api/events/${EVENT_ID}/site-seo`);
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  guardOk();
});

describe('GET /api/events/[eventId]/site-seo', () => {
  it('保存値（未編集は全項目 null）と自動生成の既定値を返す', async () => {
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.seo).toEqual(emptySiteSeo());
    expect(body.defaults).toEqual(
      defaultSiteSeo({
        eventName: EVENT_DATA.name,
        mapAddress: EVENT_DATA.mapAddress,
        startDate: EVENT_DATA.startDate,
        endDate: EVENT_DATA.endDate,
      }),
    );
    expect(body.defaults.title).toContain('森里神社 初詣');
  });

  it('ガードで弾かれたらそのまま返す', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(403);
  });
});

describe('PUT /api/events/[eventId]/site-seo', () => {
  it('seo だけを差し替えて保存し、保存後の seo を返す', async () => {
    const response = await PUT(
      putRequest({ seo: { title: '独自のタイトル', keywords: '初詣、神社' } }),
      params,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.seo).toEqual({
      title: '独自のタイトル',
      description: null,
      keywords: '初詣、神社',
    });
    expect(body.defaults.title).toContain('森里神社 初詣');
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
    const [, patch] = mocks.updateEvent.mock.calls[0];
    expect(patch.siteSettings.seo.title).toBe('独自のタイトル');
    // 他のサイト設定は現在値のまま維持される
    expect(patch.siteSettings.mapAddress).toBe(EVENT_DATA.mapAddress);
    expect(patch.siteEnabled).toBeUndefined();
  });

  it('全項目 null で自動生成に戻せる', async () => {
    const response = await PUT(
      putRequest({ seo: { title: null, description: null, keywords: null } }),
      params,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.seo).toEqual(emptySiteSeo());
    expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
  });

  it('上限を超えるタイトルは 400 で保存しない', async () => {
    const response = await PUT(
      putRequest({ seo: { title: 'あ'.repeat(61) } }),
      params,
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('タイトルは60文字までです');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('ガードで弾かれたら保存しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await PUT(
      putRequest({ seo: { title: 'タイトル' } }),
      params,
    );
    expect(response.status).toBe(403);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
