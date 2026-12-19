// lib/portal-authenticator-client.ts
// 共通ポータル（本家 push-taro.com）の Authenticator 連携を、製品側から
// 参照・検証するためのサーバー専用クライアント。
//
// 石井さんの設計: 連携は共通ポータルで1回だけ行い、後からポータルに
// 追加された製品も自動で対象になる。機種変更時の引き継ぎも、ポータルの
// 復旧IDで1回行えばポータル連携した全製品が戻る。このファイルはその
// 製品側の窓口で、製品ごとの連携（lib/authenticator.ts の
// authenticator_links）はそのまま残す。
//
// 契約（本家側 API）:
// - 対象確認: POST https://push-taro.com/api/portal/authenticator/coverage
//   ヘッダー x-portal-secret（環境変数 PORTAL_LINK_SECRET、ポータル連携と
//   共用）。body は { product: 'hatsumode', identityKey: <memberId> }。
//   応答 { success: true, portalLinked, authenticatorLinked, recoveryId }。
// - 引き継ぎ検証: POST https://push-taro.com/api/portal/authenticator/verify-recovery
//   body は { product: 'hatsumode', recoveryId, code, newIdentityKey }。
//   成功 { success: true, identityKey: <旧 memberId|null>, rebound }、
//   失敗 { success: false, error }（400 は汎用エラー、429 は試行ロック）。
//
// 失敗の扱いは lib/portal-link-shared.ts の postPortalLink と同じ
// fail-soft: シークレット未設定・通信失敗・想定外の応答では例外を投げず
// null を返し、呼び出し側は製品側の連携だけで従来どおり動く。
// ただし verify-recovery の契約上の失敗（400 / 429）は null に潰さず、
// 理由つきで返す（429 のロックを呼び出し側がそのまま伝えられるように）。
import { PORTAL_LINK_PRODUCT } from './portal-link-shared';

export const PORTAL_AUTH_COVERAGE_URL =
  'https://push-taro.com/api/portal/authenticator/coverage';
export const PORTAL_AUTH_VERIFY_RECOVERY_URL =
  'https://push-taro.com/api/portal/authenticator/verify-recovery';

/** ポータル側の連携状態（coverage の応答を寄せたもの） */
export interface PortalCoverage {
  /** この製品の本人キーが共通ポータルの会員に紐付いているか */
  portalLinked: boolean;
  /** その共通会員に Authenticator 連携が付いているか */
  authenticatorLinked: boolean;
  /** ポータルの復旧ID（連携が無ければ null） */
  recoveryId: string | null;
}

/** ポータル連携でこの製品も引き継ぎ対象になるか（純粋関数）。 */
export function isPortalCovered(coverage: PortalCoverage | null): boolean {
  return Boolean(coverage?.portalLinked && coverage?.authenticatorLinked);
}

/** 引き継ぎ検証の結果。通信不能などの fail-soft は null で表す。 */
export type PortalRecoveryVerifyResult =
  | { ok: true; identityKey: string | null; rebound: boolean }
  | { ok: false; reason: 'locked' | 'invalid' };

/** coverage のリクエストボディを組み立てる（純粋関数）。 */
export function buildPortalCoverageBody(
  memberId: string,
): Record<string, unknown> {
  return { product: PORTAL_LINK_PRODUCT, identityKey: memberId };
}

/** verify-recovery のリクエストボディを組み立てる（純粋関数）。 */
export function buildPortalVerifyRecoveryBody(
  recoveryId: string,
  code: string,
  newMemberId: string,
): Record<string, unknown> {
  return {
    product: PORTAL_LINK_PRODUCT,
    recoveryId,
    code,
    newIdentityKey: newMemberId,
  };
}

/**
 * coverage の応答 JSON を PortalCoverage に寄せる（純粋関数）。
 * 形が契約と違うものは null（呼び出し側は「ポータル対象外」に倒す）。
 */
export function parsePortalCoverageResponse(
  value: unknown,
): PortalCoverage | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.success !== true) return null;
  if (typeof v.portalLinked !== 'boolean') return null;
  if (typeof v.authenticatorLinked !== 'boolean') return null;
  if (
    v.recoveryId !== null &&
    v.recoveryId !== undefined &&
    typeof v.recoveryId !== 'string'
  ) {
    return null;
  }
  return {
    portalLinked: v.portalLinked,
    authenticatorLinked: v.authenticatorLinked,
    recoveryId: typeof v.recoveryId === 'string' && v.recoveryId ? v.recoveryId : null,
  };
}

/**
 * verify-recovery の応答 JSON を結果に寄せる（純粋関数）。
 * 契約上の失敗はステータスで理由を分ける（429 = ロック、それ以外 = 汎用）。
 * 形が契約と違うものは null（fail-soft）。
 */
export function parsePortalRecoveryResponse(
  value: unknown,
  status: number,
): PortalRecoveryVerifyResult | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.success === true) {
    if (
      v.identityKey !== null &&
      v.identityKey !== undefined &&
      typeof v.identityKey !== 'string'
    ) {
      return null;
    }
    return {
      ok: true,
      identityKey:
        typeof v.identityKey === 'string' && v.identityKey ? v.identityKey : null,
      rebound: v.rebound === true,
    };
  }
  if (v.success === false) {
    // 契約上の失敗は 400（汎用）と 429（ロック）だけ。それ以外（5xx 等）は
    // 想定外の応答として null に倒す
    if (status === 429) return { ok: false, reason: 'locked' };
    if (status === 400) return { ok: false, reason: 'invalid' };
    return null;
  }
  return null;
}

type FetchFn = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface PortalAuthenticatorClientOptions {
  secret?: string | null;
  fetchFn?: FetchFn;
  /** 通信の打ち切り（ミリ秒）。ポータル側の遅延で本処理を止めないため。 */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 3000;

function resolveSecret(
  options?: PortalAuthenticatorClientOptions,
): string | null {
  if (options && 'secret' in options) {
    return options.secret?.trim() || null;
  }
  return process.env.PORTAL_LINK_SECRET?.trim() || null;
}

async function postPortalAuthenticator(
  url: string,
  body: Record<string, unknown>,
  options?: PortalAuthenticatorClientOptions,
): Promise<{ status: number; data: unknown } | null> {
  const secret = resolveSecret(options);
  if (!secret) return null;
  const doFetch: FetchFn = options?.fetchFn ?? ((u, init) => fetch(u, init));
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } catch (error) {
    console.warn('[portal-authenticator] 共通ポータルへの送信でエラー:', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * この本人キーがポータル連携の対象かを確認する。
 * シークレット未設定・通信失敗・想定外の応答では null（対象外として扱う）。
 */
export async function fetchPortalCoverage(
  memberId: string,
  options?: PortalAuthenticatorClientOptions,
): Promise<PortalCoverage | null> {
  if (!memberId) return null;
  const result = await postPortalAuthenticator(
    PORTAL_AUTH_COVERAGE_URL,
    buildPortalCoverageBody(memberId),
    options,
  );
  if (!result || result.status < 200 || result.status >= 300) {
    if (result) {
      console.warn(
        '[portal-authenticator] coverage の確認が失敗:',
        result.status,
      );
    }
    return null;
  }
  return parsePortalCoverageResponse(result.data);
}

/**
 * ポータルの復旧ID＋コードを検証し、新端末の本人キーへ付け替えさせる。
 * 成功時は旧端末の本人キー（この製品での旧 memberId）を返す。ポータル側に
 * この製品の旧キーが無い場合は identityKey が null になる（呼び出し側は
 * 理由を明かさず汎用エラーにする）。
 * 契約上の失敗（400 / 429）は理由つき、通信失敗などは null を返す。
 */
export async function verifyPortalRecovery(
  recoveryId: string,
  code: string,
  newMemberId: string,
  options?: PortalAuthenticatorClientOptions,
): Promise<PortalRecoveryVerifyResult | null> {
  if (!recoveryId || !code || !newMemberId) return null;
  const result = await postPortalAuthenticator(
    PORTAL_AUTH_VERIFY_RECOVERY_URL,
    buildPortalVerifyRecoveryBody(recoveryId, code, newMemberId),
    options,
  );
  if (!result) return null;
  const parsed = parsePortalRecoveryResponse(result.data, result.status);
  if (parsed) return parsed;
  // 応答本文が読めなくても、ステータス自体が契約上の失敗を表す場合は
  // その理由で返す（429 のロックを通信失敗に潰さない）。
  if (result.status === 429) return { ok: false, reason: 'locked' };
  if (result.status === 400) return { ok: false, reason: 'invalid' };
  console.warn(
    '[portal-authenticator] verify-recovery が想定外の応答:',
    result.status,
  );
  return null;
}
