// app/api/ai/v1/events/[eventId]/push/send/route.test.ts
// AI編集のプッシュ即時送信 API:
// - 認証で弾かれたら送信しない
// - 正常時は管理画面と同じ経路（campaign 作成→executeCampaign）で送り、
//   履歴（action='send'）が残る
// - 送信に失敗したら 502 で、履歴は残さない
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  createCampaignRecord: vi.fn(),
  executeCampaign: vi.fn(),
  getCampaign: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-push', () => ({
  createCampaignRecord: mocks.createCampaignRecord,
  executeCampaign: mocks.executeCampaign,
  getCampaign: mocks.getCampaign,
  jstDateTimeString: () => '2026-12-31T10:00',
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/push/send`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'secret' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.createCampaignRecord.mockResolvedValue({
    id: 'campaign-1',
    title: '初詣のご案内',
    body: '本文です',
    kind: 'instant',
    status: 'scheduled',
    scheduledAt: '2026-12-31T10:00',
  });
  mocks.executeCampaign.mockResolvedValue({ sent: true, sentCount: 42 });
  mocks.getCampaign.mockResolvedValue({
    id: 'campaign-1',
    title: '初詣のご案内',
    body: '本文です',
    kind: 'instant',
    status: 'sent',
    scheduledAt: '2026-12-31T10:00',
    sentCount: 42,
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/push/send', () => {
  it('認証で弾かれたらそのエラーを返し、送信しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest({ title: 't', body: 'b' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
    expect(mocks.executeCampaign).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('管理画面と同じ経路で即時送信し、履歴が残る', async () => {
    const response = await POST(
      postRequest({ title: '初詣のご案内', body: '本文です' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.createCampaignRecord).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        title: '初詣のご案内',
        body: '本文です',
        kind: 'instant',
        scheduledAt: '2026-12-31T10:00',
        ownerUid: 'owner-1',
      }),
    );
    expect(mocks.executeCampaign).toHaveBeenCalledWith(EVENT_ID, 'campaign-1');
    const body = await response.json();
    expect(body.campaign.status).toBe('sent');
    expect(body.summary).toContain('即時送信しました');
    expect(body.summary).toContain('42人');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'send', target: 'push' }),
    );
  });

  it('送信に失敗したら 502 で、履歴は残さない', async () => {
    mocks.executeCampaign.mockResolvedValue({
      sent: false,
      reason: 'トピック購読者がいません',
    });
    mocks.getCampaign.mockResolvedValue({
      id: 'campaign-1',
      title: '初詣のご案内',
      status: 'failed',
    });
    const response = await POST(
      postRequest({ title: '初詣のご案内', body: '本文です' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.error).toContain('配信に失敗しました');
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('タイトルや本文が空なら 400 で、作成しない', async () => {
    const response = await POST(postRequest({ title: ' ', body: '' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
    expect(mocks.executeCampaign).not.toHaveBeenCalled();
  });
});
