// app/api/ai/v1/events/route.test.ts
// AI編集のイベント発見 API:
// - キーだけで所属イベント（id・名前・状態・期間）が返る
// - 認証で弾かれたらそのままエラーを返す（イベント情報は出さない）
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKeyDiscovery: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKeyDiscovery: mocks.requireAiEditKeyDiscovery,
}));

import { GET } from './route';

const EVENT = {
  id: 'event-1',
  name: 'テスト神社',
  status: 'live',
  startDate: '2026-12-01',
  endDate: '2027-01-31',
  endDateUndecided: false,
  ownerUid: 'owner-1',
  couponCap: 100,
};

function getRequest() {
  return new Request('http://localhost/api/ai/v1/events', {
    headers: { 'X-AI-Key': 'secret' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKeyDiscovery.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: EVENT,
  });
});

describe('GET /api/ai/v1/events（キーからのイベント発見）', () => {
  it('キーの所属イベントだけを返す', async () => {
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      events: [
        {
          id: 'event-1',
          name: 'テスト神社',
          status: 'live',
          startDate: '2026-12-01',
          endDate: '2027-01-31',
          endDateUndecided: false,
        },
      ],
    });
  });

  it('認証エラーはそのまま返し、イベント情報は出さない', async () => {
    mocks.requireAiEditKeyDiscovery.mockResolvedValue({
      error: NextResponse.json(
        { error: 'AI編集キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.events).toBeUndefined();
  });
});
