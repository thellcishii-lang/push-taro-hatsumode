// app/api/ai/v1/events/[eventId]/schedule/[entryId]/route.test.ts
// AI編集の行事削除 API:
// - 認証で弾かれたら削除しない
// - 正常時は管理画面と同じ deleteScheduleEntry で消し、履歴が残る
// - 存在しない id は 404
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getScheduleEntry: vi.fn(),
  deleteScheduleEntry: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-schedule', () => ({
  getScheduleEntry: mocks.getScheduleEntry,
  deleteScheduleEntry: mocks.deleteScheduleEntry,
  updateScheduleEntry: vi.fn(),
  validateScheduleEntryInput: vi.fn(),
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';

const EVENT_ID = 'event-1';
const ENTRY_ID = 'entry-1';

const ENTRY = {
  id: ENTRY_ID,
  title: '歳旦祭',
  date: '2027-01-01',
  startTime: '00:00',
  endTime: null,
  place: '本殿',
  note: '',
};

function deleteRequest() {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/schedule/${ENTRY_ID}`,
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
  mocks.getScheduleEntry.mockResolvedValue(ENTRY);
  mocks.deleteScheduleEntry.mockResolvedValue(true);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/schedule/[entryId]', () => {
  it('認証で弾かれたらそのエラーを返し、削除しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, entryId: ENTRY_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.deleteScheduleEntry).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('対象の行事だけを削除し、履歴が残る', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, entryId: ENTRY_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.deleteScheduleEntry).toHaveBeenCalledWith(EVENT_ID, ENTRY_ID);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.summary).toContain('行事を削除しました');
    expect(body.summary).toContain('歳旦祭');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        action: 'delete',
        target: `schedule/${ENTRY_ID}`,
      }),
    );
  });

  it('存在しない id は 404 で、削除しない', async () => {
    mocks.getScheduleEntry.mockResolvedValue(null);
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ eventId: EVENT_ID, entryId: 'missing' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.deleteScheduleEntry).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
