// app/api/ai/v1/events/[eventId]/images/route.test.ts
// AI編集キーの画像アップロード API:
// - 正常アップロードで url と storagePath（ai-uploads）を返し、
//   編集ログに記録する
// - 画像の検証（形式・サイズ）で弾かれたら保存しない
// - ガード（401・429 など）で弾かれたらそのまま返し、保存しない
//   （レート制限はガード側のキー単位クォータで効く）
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  save: vi.fn(),
  makePublic: vi.fn(),
  file: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({ name: 'test-bucket', file: mocks.file }),
  }),
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function uploadRequest(file: File | null) {
  const form = new FormData();
  if (file) form.append('file', file);
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/images`, {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret' },
    body: form,
  });
}

function callPost(file: File | null) {
  return POST(uploadRequest(file), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.file.mockReturnValue({
    save: mocks.save,
    makePublic: mocks.makePublic,
  });
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/images', () => {
  it('正常アップロードで url と storagePath を返し、ログに残る', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'hero.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(
      /^events\/event-1\/ai-uploads\/.+\.jpg$/,
    );
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(body.summary).toContain('アップロード');
    expect(mocks.file).toHaveBeenCalledWith(body.storagePath);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.makePublic).toHaveBeenCalledTimes(1);
    expect(mocks.recordAiEditLog).toHaveBeenCalledTimes(1);
  });

  it('file が無ければ 400 で、保存しない', async () => {
    const response = await callPost(null);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('対応外の形式は 400 で、保存しない', async () => {
    const file = new File([new Uint8Array([1])], 'a.gif', {
      type: 'image/gif',
    });
    const response = await callPost(file);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('5MB超は 400 で、保存しない', async () => {
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'a.png', {
      type: 'image/png',
    });
    const response = await callPost(file);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('キーが不正ならガードの 401 をそのまま返し、保存しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json(
        { error: 'AI編集キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('レート制限超過ならガードの 429 をそのまま返し、保存しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json(
        {
          error: '利用回数の上限に達しました。10秒ほど待ってから再試行してください。',
          retryAfterSeconds: 10,
        },
        { status: 429 },
      ),
    });
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.retryAfterSeconds).toBe(10);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
