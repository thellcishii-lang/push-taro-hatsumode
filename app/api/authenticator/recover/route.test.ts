// app/api/authenticator/recover/route.test.ts
// 引き継ぎが製品側の連携を先に検証し、見つからない（not_found）場合だけ
// 共通ポータルの復旧IDとして試すことを検証する。
// 製品側でコード不一致・ロックの場合はポータルへ回さない。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(async () => null),
  findActiveLinkByUid: vi.fn(),
  getVerifiedIdentity: vi.fn(),
  retargetLink: vi.fn(async () => {}),
  transferMemberData: vi.fn(),
  verifyRecoveryCode: vi.fn(),
  verifyPortalRecovery: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));

vi.mock('@/lib/authenticator', () => ({
  findActiveLinkByUid: mocks.findActiveLinkByUid,
  getVerifiedIdentity: mocks.getVerifiedIdentity,
  normalizeRecoveryId: (input: string) =>
    String(input || '')
      .toUpperCase()
      .replace(/[^0-9A-Z]/g, ''),
  retargetLink: mocks.retargetLink,
  transferMemberData: mocks.transferMemberData,
  verifyRecoveryCode: mocks.verifyRecoveryCode,
}));

vi.mock('@/lib/totp', () => ({
  isValidRecoveryId: (input: string) =>
    String(input || '').replace(/[^0-9A-Za-z]/g, '').length === 10,
}));

vi.mock('@/lib/event-coupon', () => ({
  memberIdForDevice: (uid: string) => `member-of-${uid}`,
}));

vi.mock('@/lib/portal-authenticator-client', () => ({
  verifyPortalRecovery: mocks.verifyPortalRecovery,
}));

import { POST } from './route';

const IDENTITY = { uid: 'uid-new', memberId: 'member-new' };
const GENERIC_ERROR = '復旧IDまたはコードが正しくありません';

function postRequest(recoveryId = '8KQ3Z-9W4MD', code = '123456') {
  return new Request('http://localhost/api/authenticator/recover', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ recoveryId, code }),
  });
}

function localNotFound() {
  mocks.verifyRecoveryCode.mockResolvedValue({
    result: { ok: false, reason: 'not_found' },
    link: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.getVerifiedIdentity.mockResolvedValue(IDENTITY);
  mocks.findActiveLinkByUid.mockResolvedValue(null);
  mocks.transferMemberData.mockResolvedValue({ transferredEventIds: ['event-1', 'event-2'] });
  mocks.verifyPortalRecovery.mockResolvedValue(null);
});

describe('POST /api/authenticator/recover（製品側の連携）', () => {
  it('製品側で検証できれば付け替えて連携の所有者も移し、ポータルへは回さない', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: true, step: 1 },
      link: { customerUid: 'uid-old', memberId: 'member-old', recoveryId: '8KQ3Z9W4MD' },
    });
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ alreadyCurrent: false, eventCount: 2 });
    expect(mocks.transferMemberData).toHaveBeenCalledWith(
      { uid: 'uid-old', memberId: 'member-old' },
      IDENTITY,
    );
    expect(mocks.retargetLink).toHaveBeenCalled();
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('同じ端末での確認は付け替え不要', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: true, step: 1 },
      link: { customerUid: 'uid-new', memberId: 'member-new', recoveryId: '8KQ3Z9W4MD' },
    });
    const response = await POST(postRequest());
    await expect(response.json()).resolves.toEqual({ alreadyCurrent: true, eventCount: 0 });
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });

  it('製品側でコード不一致ならポータルへ回さず汎用エラー', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'invalid' },
      link: { customerUid: 'uid-old', memberId: 'member-old', recoveryId: '8KQ3Z9W4MD' },
    });
    const response = await POST(postRequest());
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: GENERIC_ERROR });
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('製品側でロック中なら 429 で、ポータルへ回さない', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'locked' },
      link: { customerUid: 'uid-old', memberId: 'member-old', recoveryId: '8KQ3Z9W4MD' },
    });
    const response = await POST(postRequest());
    expect(response.status).toBe(429);
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('この端末に別の連携が有効なら、どちらの検証もしない', async () => {
    mocks.findActiveLinkByUid.mockResolvedValue({ recoveryId: 'ZZZZZ99999' });
    const response = await POST(postRequest());
    expect(response.status).toBe(400);
    expect(mocks.verifyRecoveryCode).not.toHaveBeenCalled();
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });
});

describe('POST /api/authenticator/recover（ポータル経由）', () => {
  it('製品側に連携が無ければポータルで検証し、旧本人キーから付け替える', async () => {
    localNotFound();
    mocks.verifyPortalRecovery.mockResolvedValue({
      ok: true,
      identityKey: 'member-old',
      rebound: true,
    });
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      alreadyCurrent: false,
      eventCount: 2,
      viaPortal: true,
    });
    expect(mocks.verifyPortalRecovery).toHaveBeenCalledWith(
      '8KQ3Z9W4MD',
      '123456',
      'member-new',
    );
    expect(mocks.transferMemberData).toHaveBeenCalledWith(
      { uid: '', memberId: 'member-old' },
      IDENTITY,
    );
    // ポータル経由では製品側の連携ドキュメントを移さない（正はポータル側）
    expect(mocks.retargetLink).not.toHaveBeenCalled();
  });

  it('ポータルの旧本人キーが今の端末と同じなら付け替え不要', async () => {
    localNotFound();
    mocks.verifyPortalRecovery.mockResolvedValue({
      ok: true,
      identityKey: 'member-new',
      rebound: false,
    });
    const response = await POST(postRequest());
    await expect(response.json()).resolves.toEqual({
      alreadyCurrent: true,
      eventCount: 0,
      viaPortal: true,
    });
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });

  it('ポータル側にこの製品の旧キーが無ければ理由を明かさず汎用エラー', async () => {
    localNotFound();
    mocks.verifyPortalRecovery.mockResolvedValue({
      ok: true,
      identityKey: null,
      rebound: true,
    });
    const response = await POST(postRequest());
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: GENERIC_ERROR });
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });

  it('ポータルでロック中なら 429', async () => {
    localNotFound();
    mocks.verifyPortalRecovery.mockResolvedValue({ ok: false, reason: 'locked' });
    const response = await POST(postRequest());
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('試行回数が上限'),
    });
  });

  it('ポータルで不一致・通信失敗なら汎用エラー', async () => {
    localNotFound();
    mocks.verifyPortalRecovery.mockResolvedValue({ ok: false, reason: 'invalid' });
    const invalid = await POST(postRequest());
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: GENERIC_ERROR });

    mocks.verifyPortalRecovery.mockResolvedValue(null);
    const unavailable = await POST(postRequest());
    expect(unavailable.status).toBe(400);
    await expect(unavailable.json()).resolves.toEqual({ error: GENERIC_ERROR });
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });
});
