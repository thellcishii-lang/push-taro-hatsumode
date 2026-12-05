// app/api/events/[eventId]/site/pages/[pageId]/route.test.ts
// 特設サイト（本家）向けの説明ページ公開データに、トップ紹介セクションの
// 画像の置き側 introImageSide が含まれること（本家 PR #120 が読む契約）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  getSitePage: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-site-pages', () => ({
  getSitePage: mocks.getSitePage,
}));

import { GET } from './route';

const EVENT_ID = 'event-1';
const PAGE_ID = 'page-1';

const basePage = {
  id: PAGE_ID,
  title: '高麗神社のご由緒',
  topImageUrl: 'https://example.com/top.jpg',
  blocks: [],
  published: true,
  sortOrder: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue({ id: EVENT_ID, siteEnabled: true });
});

describe('GET /api/events/[eventId]/site/pages/[pageId]', () => {
  it('introImageSide を公開ペイロードの page に含める', async () => {
    mocks.getSitePage.mockResolvedValue({
      ...basePage,
      introImageSide: 'right',
    });
    const response = await GET(
      new Request(
        `http://localhost/api/events/${EVENT_ID}/site/pages/${PAGE_ID}`,
      ),
      { params: Promise.resolve({ eventId: EVENT_ID, pageId: PAGE_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.page.introImageSide).toBe('right');
    expect(body.page.title).toBe('高麗神社のご由緒');
  });

  it('左のページは left のまま渡る', async () => {
    mocks.getSitePage.mockResolvedValue({
      ...basePage,
      introImageSide: 'left',
    });
    const response = await GET(
      new Request(
        `http://localhost/api/events/${EVENT_ID}/site/pages/${PAGE_ID}`,
      ),
      { params: Promise.resolve({ eventId: EVENT_ID, pageId: PAGE_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.page.introImageSide).toBe('left');
  });
});
