// lib/portal-authenticator-client.test.ts
// 共通ポータルの Authenticator 連携クライアントの検証:
// 契約どおりの宛先・ヘッダー・ボディで送ること、応答の寄せ方、
// シークレット未設定・通信失敗では例外を投げず null に倒れること
// （製品側の連携だけで従来どおり動く fail-soft）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPortalCoverageBody,
  buildPortalVerifyRecoveryBody,
  fetchPortalCoverage,
  isPortalCovered,
  parsePortalCoverageResponse,
  parsePortalRecoveryResponse,
  verifyPortalRecovery,
  PORTAL_AUTH_COVERAGE_URL,
  PORTAL_AUTH_VERIFY_RECOVERY_URL,
} from './portal-authenticator-client';

function fetchReturning(status: number, body: unknown) {
  return vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
}

beforeEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
});

afterEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
  vi.restoreAllMocks();
});

describe('リクエストボディ', () => {
  it('coverage は product / identityKey の形', () => {
    expect(buildPortalCoverageBody('member-1')).toEqual({
      product: 'hatsumode',
      identityKey: 'member-1',
    });
  });

  it('verify-recovery は product / recoveryId / code / newIdentityKey の形', () => {
    expect(buildPortalVerifyRecoveryBody('8KQ3Z9W4MD', '123456', 'member-new')).toEqual({
      product: 'hatsumode',
      recoveryId: '8KQ3Z9W4MD',
      code: '123456',
      newIdentityKey: 'member-new',
    });
  });
});

describe('parsePortalCoverageResponse', () => {
  it('契約どおりの応答を寄せる', () => {
    expect(
      parsePortalCoverageResponse({
        success: true,
        portalLinked: true,
        authenticatorLinked: true,
        recoveryId: '8KQ3Z9W4MD',
      }),
    ).toEqual({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z9W4MD',
    });
  });

  it('recoveryId が無ければ null に寄せる', () => {
    expect(
      parsePortalCoverageResponse({
        success: true,
        portalLinked: false,
        authenticatorLinked: false,
        recoveryId: null,
      })?.recoveryId,
    ).toBeNull();
  });

  it('形が違う応答は null', () => {
    expect(parsePortalCoverageResponse(null)).toBeNull();
    expect(parsePortalCoverageResponse({ success: false })).toBeNull();
    expect(
      parsePortalCoverageResponse({
        success: true,
        portalLinked: 'yes',
        authenticatorLinked: true,
        recoveryId: null,
      }),
    ).toBeNull();
  });
});

describe('isPortalCovered', () => {
  it('ポータル連携と Authenticator 連携の両方が付いて初めて対象', () => {
    expect(
      isPortalCovered({ portalLinked: true, authenticatorLinked: true, recoveryId: 'x' }),
    ).toBe(true);
    expect(
      isPortalCovered({ portalLinked: true, authenticatorLinked: false, recoveryId: null }),
    ).toBe(false);
    expect(
      isPortalCovered({ portalLinked: false, authenticatorLinked: true, recoveryId: 'x' }),
    ).toBe(false);
    expect(isPortalCovered(null)).toBe(false);
  });
});

describe('parsePortalRecoveryResponse', () => {
  it('成功応答を寄せる', () => {
    expect(
      parsePortalRecoveryResponse(
        { success: true, identityKey: 'member-old', rebound: true },
        200,
      ),
    ).toEqual({ ok: true, identityKey: 'member-old', rebound: true });
    expect(
      parsePortalRecoveryResponse({ success: true, identityKey: null, rebound: false }, 200),
    ).toEqual({ ok: true, identityKey: null, rebound: false });
  });

  it('失敗は 429 を locked、それ以外を invalid に分ける', () => {
    expect(parsePortalRecoveryResponse({ success: false, error: 'x' }, 429)).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(parsePortalRecoveryResponse({ success: false, error: 'x' }, 400)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('形が違う応答は null', () => {
    expect(parsePortalRecoveryResponse(null, 200)).toBeNull();
    expect(parsePortalRecoveryResponse({ ok: true }, 200)).toBeNull();
    // 5xx の失敗応答は契約上の失敗ではないため null（fail-soft）
    expect(parsePortalRecoveryResponse({ success: false, error: 'x' }, 500)).toBeNull();
  });
});

describe('fetchPortalCoverage', () => {
  it('シークレット未設定では fetch を呼ばず null を返す', async () => {
    const fetchFn = fetchReturning(200, { success: true });
    await expect(fetchPortalCoverage('member-1', { fetchFn })).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('契約どおりの宛先・ヘッダー・ボディで送り、応答を返す', async () => {
    const fetchFn = fetchReturning(200, {
      success: true,
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z9W4MD',
    });
    const result = await fetchPortalCoverage('member-1', {
      secret: 'test-secret',
      fetchFn,
    });
    expect(result).toEqual({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z9W4MD',
    });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(PORTAL_AUTH_COVERAGE_URL);
    expect(url).toBe('https://push-taro.com/api/portal/authenticator/coverage');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-portal-secret': 'test-secret',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      product: 'hatsumode',
      identityKey: 'member-1',
    });
  });

  it('環境変数のシークレットでも送れる', async () => {
    process.env.PORTAL_LINK_SECRET = 'env-secret';
    const fetchFn = fetchReturning(200, {
      success: true,
      portalLinked: false,
      authenticatorLinked: false,
      recoveryId: null,
    });
    await fetchPortalCoverage('member-1', { fetchFn });
    expect(fetchFn.mock.calls[0][1].headers).toMatchObject({
      'x-portal-secret': 'env-secret',
    });
  });

  it('非OK・通信失敗・空の memberId では例外を投げず null を返す', async () => {
    await expect(
      fetchPortalCoverage('member-1', {
        secret: 'test-secret',
        fetchFn: fetchReturning(500, { success: false }),
      }),
    ).resolves.toBeNull();
    const fetchThrow = vi.fn(async (_url: string, _init: RequestInit) => {
      throw new Error('network');
    });
    await expect(
      fetchPortalCoverage('member-1', { secret: 'test-secret', fetchFn: fetchThrow }),
    ).resolves.toBeNull();
    const fetchFn = fetchReturning(200, { success: true });
    await expect(
      fetchPortalCoverage('', { secret: 'test-secret', fetchFn }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('verifyPortalRecovery', () => {
  it('成功時は旧本人キーを返す（契約どおりの宛先・ボディ）', async () => {
    const fetchFn = fetchReturning(200, {
      success: true,
      identityKey: 'member-old',
      rebound: true,
    });
    const result = await verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
      secret: 'test-secret',
      fetchFn,
    });
    expect(result).toEqual({ ok: true, identityKey: 'member-old', rebound: true });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(PORTAL_AUTH_VERIFY_RECOVERY_URL);
    expect(url).toBe('https://push-taro.com/api/portal/authenticator/verify-recovery');
    expect(JSON.parse(init.body as string)).toEqual({
      product: 'hatsumode',
      recoveryId: '8KQ3Z9W4MD',
      code: '123456',
      newIdentityKey: 'member-new',
    });
  });

  it('429 は locked、400 は invalid として返す', async () => {
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn: fetchReturning(429, { success: false, error: 'locked' }),
      }),
    ).resolves.toEqual({ ok: false, reason: 'locked' });
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn: fetchReturning(400, { success: false, error: 'invalid' }),
      }),
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('本文が読めない 429 でも locked として返す', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: false,
      status: 429,
      json: async () => {
        throw new Error('not json');
      },
    }));
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn,
      }),
    ).resolves.toEqual({ ok: false, reason: 'locked' });
  });

  it('シークレット未設定・通信失敗・想定外の応答では null を返す', async () => {
    const fetchFn = fetchReturning(200, { success: true });
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', { fetchFn }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    const fetchThrow = vi.fn(async (_url: string, _init: RequestInit) => {
      throw new Error('network');
    });
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn: fetchThrow,
      }),
    ).resolves.toBeNull();
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn: fetchReturning(500, { success: false }),
      }),
    ).resolves.toBeNull();
  });
});
