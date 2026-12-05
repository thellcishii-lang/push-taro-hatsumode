// app/api/events/[eventId]/social-posts/photo/route.test.ts
// 投稿写真アップロード API: 所有者ガードと写真検証（実物の純粋関数）を
// 通して Storage 保存につながることを検証する。Storage はモックし、
// 保存先パスと公開 URL の形を確認する。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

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
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/social-posts/photo`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer token' },
      body: form,
    },
  );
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
    event: { id: EVENT_ID },
  });
  mocks.file.mockReturnValue({
    save: mocks.save,
    makePublic: mocks.makePublic,
  });
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/events/[eventId]/social-posts/photo', () => {
  it('正常アップロードで url と storagePath を返す', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(
      /^events\/event-1\/social-photos\/.+\.jpg$/,
    );
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(mocks.file).toHaveBeenCalledWith(body.storagePath);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.makePublic).toHaveBeenCalledTimes(1);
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

  it('所有者でなければガードの 403 をそのまま返し、保存しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
