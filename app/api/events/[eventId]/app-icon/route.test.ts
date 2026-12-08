// app/api/events/[eventId]/app-icon/route.test.ts
// ホーム画面アイコン画像アップロード API: 主催者（所有者）だけが通る
// こと、画像検証を通して app-icons に保存されることを検証する。
// Storage と認証はモックする。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  save: vi.fn(),
  makePublic: vi.fn(),
  file: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({ name: 'test-bucket', file: mocks.file }),
  }),
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function photoRequest(file: File | null) {
  const form = new FormData();
  if (file) form.append('file', file);
  return new Request(`http://localhost/api/events/${EVENT_ID}/app-icon`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token' },
    body: form,
  });
}

function callPost(file: File | null) {
  return POST(photoRequest(file), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { name: 'テストイベント' },
  });
  mocks.file.mockReturnValue({
    save: mocks.save,
    makePublic: mocks.makePublic,
  });
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/events/[eventId]/app-icon', () => {
  it('主催者は app-icons 配下に保存し URL を返す', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'icon.png', {
      type: 'image/png',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(/^events\/event-1\/app-icons\/.+\.png$/);
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('主催者でなければそのエラーを返し、保存しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: new Response(JSON.stringify({ error: '権限がありません' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    const file = new File([new Uint8Array([1])], 'icon.png', {
      type: 'image/png',
    });
    const response = await callPost(file);
    expect(response.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('対応外の形式は 400 で、保存しない', async () => {
    const file = new File([new Uint8Array([1])], 'icon.gif', {
      type: 'image/gif',
    });
    const response = await callPost(file);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('5MB超は 400 で、保存しない', async () => {
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'icon.png', {
      type: 'image/png',
    });
    const response = await callPost(file);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('file が無ければ 400 で、保存しない', async () => {
    const response = await callPost(null);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
