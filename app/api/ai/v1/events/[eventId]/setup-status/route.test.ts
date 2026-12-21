// app/api/ai/v1/events/[eventId]/setup-status/route.test.ts
// ガイド付きセットアップ状況 API:
// - 認証で弾かれたら状況を返さない
// - 実データ（件数・設定）から items / next / summary が返る
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySiteSettings } from '@/lib/event-site';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  listExhibitors: vi.fn(),
  listCoupons: vi.fn(),
  listSitePages: vi.fn(),
  listScheduleEntries: vi.fn(),
  listCampaigns: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
  listCoupons: mocks.listCoupons,
}));
vi.mock('@/lib/event-site-pages', () => ({
  listSitePages: mocks.listSitePages,
}));
vi.mock('@/lib/event-schedule', () => ({
  listScheduleEntries: mocks.listScheduleEntries,
}));
vi.mock('@/lib/event-push', () => ({
  listCampaigns: mocks.listCampaigns,
}));

import { GET } from './route';

const EVENT_ID = 'evt-1';

function eventFixture() {
  return {
    id: EVENT_ID,
    name: '飯能神社',
    startDate: '2026-12-31',
    endDate: '2027-01-10',
    endDateUndecided: false,
    bandDisplayName: null,
    omikujiEnabled: true,
    gachaEnabled: false,
    gachaPrizes: [],
    adsEnabled: false,
    adsSlots: 3,
    adsPrice: null,
    adsApplicationEnabled: false,
    couponSettings: { enabled: true, mode: 'immediate' },
    siteEnabled: false,
    siteSettings: emptySiteSettings(),
    status: 'live',
  };
}

function getRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/setup-status`,
    { headers: { 'X-AI-Key': 'secret' } },
  );
}

const params = () => ({ params: Promise.resolve({ eventId: EVENT_ID }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: eventFixture(),
  });
  mocks.listExhibitors.mockResolvedValue([]);
  mocks.listCoupons.mockResolvedValue([]);
  mocks.listSitePages.mockResolvedValue([]);
  mocks.listScheduleEntries.mockResolvedValue([]);
  mocks.listCampaigns.mockResolvedValue([]);
});

describe('GET /api/ai/v1/events/[eventId]/setup-status', () => {
  it('未完了項目と次にやることが返る', async () => {
    const response = await GET(getRequest(), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.event.id).toBe(EVENT_ID);
    expect(body.next.key).toBe('venue');
    expect(body.summary).toContain('会場・住所');
    const topImage = body.items.find(
      (item: { key: string }) => item.key === 'topImage',
    );
    expect(topImage.via).toBe('image');
    expect(body.links.visitor).toContain(`/e/${EVENT_ID}`);
  });

  it('認証で弾かれたらそのエラーをそのまま返し、件数取得をしない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キーが違います' }, { status: 401 }),
    });
    const response = await GET(getRequest(), params());
    expect(response.status).toBe(401);
    expect(mocks.listCoupons).not.toHaveBeenCalled();
  });
});
