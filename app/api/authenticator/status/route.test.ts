// app/api/authenticator/status/route.test.ts
// 連携状態が製品側の連携に加えて、共通ポータルの対象かどうか
// （portalCovered / portalRecoveryId）を返すことを検証する。
// ポータル確認に失敗したら製品側の判定だけで従来どおり返す。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(async () => null),
  findActiveLinkByUid: vi.fn(),
  getVerifiedIdentity: vi.fn(),
  fetchPortalCoverage: vi.fn(),
  getMemberAlias: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));

vi.mock('@/lib/authenticator', () => ({
  findActiveLinkByUid: mocks.findActiveLinkByUid,
  formatRecoveryId: (raw: string) =>
    raw.length === 10 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw,
  getVerifiedIdentity: mocks.getVerifiedIdentity,
}));

vi.mock('@/lib/member-alias', () => ({
  getMemberAlias: mocks.getMemberAlias,
}));

vi.mock('@/lib/portal-authenticator-client', () => ({
  fetchPortalCoverage: mocks.fetchPortalCoverage,
  isPortalCovered: (
    coverage: { portalLinked: boolean; authenticatorLinked: boolean } | null,
  ) => Boolean(coverage?.portalLinked && coverage?.authenticatorLinked),
}));

import { POST } from './route';

function postRequest() {
  return new Request('http://localhost/api/authenticator/status', {
    method: 'POST',
    headers: { Authorization: 'Bearer token' },
    body: '{}',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.getVerifiedIdentity.mockResolvedValue({ uid: 'uid-1', memberId: 'member-1' });
  mocks.findActiveLinkByUid.mockResolvedValue(null);
  mocks.fetchPortalCoverage.mockResolvedValue(null);
  mocks.getMemberAlias.mockResolvedValue(null);
});

describe('POST /api/authenticator/status', () => {
  it('未連携・ポータル対象外では従来どおりオフを返す', async () => {
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      linked: false,
      recoveryId: null,
      portalCovered: false,
      portalRecoveryId: null,
      memberId: 'member-1',
    });
    expect(mocks.fetchPortalCoverage).toHaveBeenCalledWith('member-1');
  });

  it('製品側で未連携でもポータル対象なら portalCovered とポータルの復旧IDを返す', async () => {
    mocks.fetchPortalCoverage.mockResolvedValue({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z9W4MD',
    });
    const response = await POST(postRequest());
    await expect(response.json()).resolves.toMatchObject({
      linked: false,
      recoveryId: null,
      portalCovered: true,
      portalRecoveryId: '8KQ3Z-9W4MD',
    });
  });

  it('ポータル連携だけで Authenticator 連携が無ければ対象外', async () => {
    mocks.fetchPortalCoverage.mockResolvedValue({
      portalLinked: true,
      authenticatorLinked: false,
      recoveryId: null,
    });
    const response = await POST(postRequest());
    await expect(response.json()).resolves.toMatchObject({
      portalCovered: false,
      portalRecoveryId: null,
    });
  });

  it('製品側の連携はポータルの状態と併せて返す', async () => {
    mocks.findActiveLinkByUid.mockResolvedValue({ recoveryId: '8KQ3Z9W4MD' });
    mocks.fetchPortalCoverage.mockResolvedValue({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z9W4MD',
    });
    const response = await POST(postRequest());
    await expect(response.json()).resolves.toMatchObject({
      linked: true,
      recoveryId: '8KQ3Z-9W4MD',
      portalCovered: true,
      portalRecoveryId: '8KQ3Z-9W4MD',
    });
  });

  it('ポータル確認に失敗（null）しても製品側の判定だけで返す', async () => {
    mocks.findActiveLinkByUid.mockResolvedValue({ recoveryId: '8KQ3Z9W4MD' });
    mocks.fetchPortalCoverage.mockResolvedValue(null);
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      linked: true,
      portalCovered: false,
      portalRecoveryId: null,
    });
  });

  it('別名が付いた端末では、別名解決済みの本人キーを返す（タイル同期と同じキー）', async () => {
    mocks.getMemberAlias.mockResolvedValue('member-alias-resolved');
    const response = await POST(postRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      memberId: 'member-alias-resolved',
    });
    expect(mocks.getMemberAlias).toHaveBeenCalledWith('member-1');
    expect(mocks.fetchPortalCoverage).toHaveBeenCalledWith(
      'member-alias-resolved',
    );
  });

  it('認証が無ければ 401 で、ポータル確認もしない', async () => {
    mocks.getVerifiedIdentity.mockResolvedValue(null);
    const response = await POST(postRequest());
    expect(response.status).toBe(401);
    expect(mocks.fetchPortalCoverage).not.toHaveBeenCalled();
  });
});
