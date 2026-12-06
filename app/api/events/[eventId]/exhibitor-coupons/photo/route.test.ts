// app/api/events/[eventId]/exhibitor-coupons/photo/route.test.ts
// クーポン画像アップロード API（出店者本人）: 出店者ガードと画像検証を
// 通して、主催者向けと同じ保存先（coupon-photos）に保存されることを
// 検証する。Storage と認証はモックする。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRequestAuth: vi.fn(),
  getExhibitor: vi.fn(),
  save: vi.fn(),
  makePublic: vi.fn(),
  file: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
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
    `http://localhost/api/events/${EVENT_ID}/exhibitor-coupons/photo`,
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
  mocks.getRequestAuth.mockResolvedValue({
    exhibitor: { eventId: EVENT_ID, exhibitorId: 'exhibitor-1' },
  });
  mocks.getExhibitor.mockResolvedValue({ id: 'exhibitor-1', name: '自社' });
  mocks.file.mockReturnValue({
    save: mocks.save,
    makePublic: mocks.makePublic,
  });
  mocks.save.mockResolvedValue(undefined);
  mocks.makePublic.mockResolvedValue(undefined);
});

describe('POST /api/events/[eventId]/exhibitor-coupons/photo', () => {
  it('正常アップロードで coupon-photos 配下に保存し URL を返す', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'a.webp', {
      type: 'image/webp',
    });
    const response = await callPost(file);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.storagePath).toMatch(
      /^events\/event-1\/coupon-photos\/.+\.webp$/,
    );
    expect(body.url).toBe(
      `https://storage.googleapis.com/test-bucket/${body.storagePath}`,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('未認証は 401 で、保存しない', async () => {
    mocks.getRequestAuth.mockResolvedValue(null);
    const file = new File([new Uint8Array([1])], 'a.jpg', {
      type: 'image/jpeg',
    });
    const response = await callPost(file);
    expect(response.status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('別イベントの出店者は 403 で、保存しない', async () => {
    mocks.getRequestAuth.mockResolvedValue({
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
});
