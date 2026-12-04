// app/api/contact-relay/route.test.ts
// お問い合わせ中継 API:
// - 署名検証に失敗したら 401 で中継しない
// - 入力不正は 400、中継結果のステータス（404/429/502）をそのまま返す
// - 429 では Retry-After ヘッダーを付ける
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyProvisioningRequest: vi.fn(),
  relayContact: vi.fn(),
}));

vi.mock('@/lib/provisioning-auth', () => ({
  verifyProvisioningRequest: mocks.verifyProvisioningRequest,
}));
vi.mock('@/lib/contact-relay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/contact-relay')>()),
  relayContact: mocks.relayContact,
}));

import { POST } from './route';

const validBody = {
  eventId: 'event-1',
  visitorName: '山田',
  replyTo: 'visitor@example.com',
  subject: '駐車場について',
  body: '駐車場はありますか？',
  siteName: '森里神社 初詣特設サイト',
};

function postRequest(body: unknown) {
  return new Request('http://localhost/api/contact-relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyProvisioningRequest.mockResolvedValue(true);
  mocks.relayContact.mockResolvedValue({ ok: true, status: 200 });
});

describe('POST /api/contact-relay', () => {
  it('署名検証に失敗したら 401 で中継しない', async () => {
    mocks.verifyProvisioningRequest.mockResolvedValue(false);
    const res = await POST(postRequest(validBody));
    expect(res.status).toBe(401);
    expect(mocks.relayContact).not.toHaveBeenCalled();
  });

  it('JSON でない本文は署名検証後に 400', async () => {
    const res = await POST(postRequest('not-json'));
    expect(res.status).toBe(400);
    expect(mocks.relayContact).not.toHaveBeenCalled();
  });

  it('入力不正（replyTo 形式不正）は 400 で中継しない', async () => {
    const res = await POST(postRequest({ ...validBody, replyTo: 'xxx' }));
    expect(res.status).toBe(400);
    expect(mocks.relayContact).not.toHaveBeenCalled();
  });

  it('正常時は 200 { ok: true } を返し、正規化した入力で中継する', async () => {
    const res = await POST(postRequest(validBody));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(mocks.relayContact).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'event-1', replyTo: 'visitor@example.com' }),
    );
  });

  it('イベントが無ければ中継結果の 404 をそのまま返す', async () => {
    mocks.relayContact.mockResolvedValue({
      ok: false,
      status: 404,
      error: 'イベントが見つかりません',
    });
    const res = await POST(postRequest(validBody));
    expect(res.status).toBe(404);
  });

  it('レート制限時は 429 と Retry-After を返す', async () => {
    mocks.relayContact.mockResolvedValue({
      ok: false,
      status: 429,
      error: '送信が集中しています',
      retryAfterSeconds: 120,
    });
    const res = await POST(postRequest(validBody));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('120');
  });

  it('送信失敗時は中継結果の 502 をそのまま返す', async () => {
    mocks.relayContact.mockResolvedValue({
      ok: false,
      status: 502,
      error: 'メール送信に失敗しました',
    });
    const res = await POST(postRequest(validBody));
    expect(res.status).toBe(502);
  });
});
