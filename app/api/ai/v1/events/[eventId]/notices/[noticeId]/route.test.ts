// app/api/ai/v1/events/[eventId]/notices/[noticeId]/route.test.ts
// AI編集のお知らせ削除 API:
// - 認証で弾かれたら削除しない
// - 正常時は対象の1件だけを外して保存し、履歴（action='delete'）が残る
// - 範囲外・数値でない id は 404 で、保存しない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  updateEvent: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';
import { emptySiteSettings, type SiteSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

const NOTICES = [
  { date: '2026-12-05', text: 'お知らせ1' },
  { date: '2026-12-20', text: 'お知らせ2' },
  { date: '2026-12-31', text: 'お知らせ3' },
];

function siteSettingsWithNotices(): SiteSettings {
  return { ...emptySiteSettings(), notices: [...NOTICES] };
}

function deleteRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/notices/1`,
    { method: 'DELETE', headers: { 'X-AI-Key': 'secret' } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      siteEnabled: true,
      siteSettings: siteSettingsWithNotices(),
    },
  });
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/notices/[noticeId]', () => {
  it('認証で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, noticeId: '1' }),
    });
    expect(response.status).toBe(401);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('対象の1件だけを外して保存し、履歴が残る', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, noticeId: '1' }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        siteEnabled: true,
        siteSettings: expect.objectContaining({
          notices: [NOTICES[0], NOTICES[2]],
        }),
      }),
    );
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.notice).toEqual({ id: '1', ...NOTICES[1] });
    expect(body.summary).toContain('お知らせを削除しました');
    expect(body.summary).toContain('お知らせ2');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'delete', target: 'notices/1' }),
    );
  });

  it('範囲外の id は 404 で、保存しない', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, noticeId: '3' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('数値でない id は 404 で、保存しない', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, noticeId: 'abc' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
