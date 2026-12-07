// app/api/events/[eventId]/exhibitors/photo/route.test.ts
// お店の写真アップロード API: 主催者（所有者）と出店者本人のどちらでも
// 通ること、第三者は弾くこと、画像検証を通して exhibitor-photos に
// 保存されることを検証する。Storage と認証はモックする。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getRequestAuth: vi.fn(),
  getExhibitor: vi.fn(),
  save: vi.fn(),
  makePublic: vi.fn(),
  file: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
  getRequestAuth: mocks.getRequestAuth,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return { ...actual, getExhibitor: mocks.getExhibitor };
});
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
    `http://localhost/api/events/${EVENT_ID}/exhibitors/photo`,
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

function ownerOk() {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { name: 'テストイベント' },
  });
}

function notOwner(status = 403) {
  mocks.requireEventOwner.mockResolvedValue({
    error: new Response(JSON.stringify({ error: '権限がありません' }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  ownerOk();
  mocks.getRequestAuth.mockResolvedValue({ uid: 'someone', exhibitor: null });
  mocks.getExhibitor.mockResolvedValue({ id: 'exhibitor-1', name: '自社' });
  mocks.file.mockReturnValue({
    save: mocks.save,
    makePublic: mocks.makePublic,
  });
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/events/[eventId]/exhibitors/photo', () => {
  it('主催者は exhibitor-photos 配下に保存し URL を返す', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(
      /^events\/event-1\/exhibitor-photos\/.+\.jpg$/,
    );
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('出店者本人（所有者でない）でも保存できる', async () => {
    notOwner();
    mocks.getRequestAuth.mockResolvedValue({
      uid: 'exhibitor-uid',
      exhibitor: { eventId: EVENT_ID, exhibitorId: 'exhibitor-1' },
    });
    const file = new File([new Uint8Array([1])], 'a.png', {
      type: 'image/png',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(
      /^events\/event-1\/exhibitor-photos\/.+\.png$/,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('未認証は 401 で、保存しない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: new Response(JSON.stringify({ error: '認証が必要です' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    mocks.getRequestAuth.mockResolvedValue(null);
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('別イベントの出店者は 403 で、保存しない', async () => {
    notOwner();
    mocks.getRequestAuth.mockResolvedValue({
      uid: 'exhibitor-uid',
      exhibitor: { eventId: 'other-event', exhibitorId: 'exhibitor-1' },
    });
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(403);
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
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
