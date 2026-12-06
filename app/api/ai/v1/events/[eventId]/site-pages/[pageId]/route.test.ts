// app/api/ai/v1/events/[eventId]/site-pages/[pageId]/route.test.ts
// AI編集の説明ページ削除 API:
// - 認証で弾かれたら削除しない
// - 正常時は管理画面と同じ deleteSitePage で消し、履歴が残る
// - 存在しない id は 404
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getSitePage: vi.fn(),
  deleteSitePage: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-site', () => ({
  normalizeSitePageInput: vi.fn(),
}));
vi.mock('@/lib/event-site-pages', () => ({
  getSitePage: mocks.getSitePage,
  deleteSitePage: mocks.deleteSitePage,
  updateSitePage: vi.fn(),
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';

const EVENT_ID = 'event-1';
const PAGE_ID = 'page-1';

const PAGE = {
  id: PAGE_ID,
  title: '高麗神社のご由緒',
  topImageUrl: null,
  introImageSide: 'left',
  blocks: [],
  published: true,
  sortOrder: 0,
};

function deleteRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/site-pages/${PAGE_ID}`,
    { method: 'DELETE', headers: { 'X-AI-Key': 'secret' } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.getSitePage.mockResolvedValue(PAGE);
  mocks.deleteSitePage.mockResolvedValue(true);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/site-pages/[pageId]', () => {
  it('認証で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, pageId: PAGE_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.deleteSitePage).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('対象のページだけを削除し、履歴が残る', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, pageId: PAGE_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.deleteSitePage).toHaveBeenCalledWith(EVENT_ID, PAGE_ID);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.summary).toContain('説明ページを削除しました');
    expect(body.summary).toContain('高麗神社のご由緒');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'delete',
        target: `site-pages/${PAGE_ID}`,
      }),
    );
  });

  it('存在しない id は 404 で、削除しない', async () => {
    mocks.getSitePage.mockResolvedValue(null);
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, pageId: 'missing' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.deleteSitePage).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
