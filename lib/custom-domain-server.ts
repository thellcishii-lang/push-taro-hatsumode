// lib/custom-domain-server.ts
// 特設サイトの独自ドメイン申請を本家（push-taro.com）へ中継する
// サーバー専用クライアント。主催者コンソールの API
// （app/api/events/[eventId]/custom-domain）からのみ呼ぶ。
//
// 認証はプロビジョニングと同じ HMAC 方式（lib/hmac.ts）:
// - X-Event-Key-Id / X-Event-Timestamp / X-Event-Signature
// - 署名は HMAC-SHA256(secret, `${timestamp}.${rawBody}`) の hex
// - GET は rawBody='' で署名する
// 鍵は本アプリが発行した本家連携用 API キー（apiKeys コレクション）のうち、
// 本家側が HATSUMODE_PROVISIONING_KEY_ID / _SECRET として保持しているものと
// 同じペアを使う。鍵そのものはクライアントへ絶対に出さない。
//
// 本家側の受付は PR #107（app/api/custom-domains）。対象商品は
// product='hatsumode'、siteId はイベント ID。
import { findActiveApiKey } from './api-keys';
import { db } from './firebase-admin';
import { computeSignature } from './hmac';
import { HONKE_BASE_URL } from './honke-handoff';
import type { CustomDomainInfo } from './custom-domain';

/** 署名に使う連携キーのペア。 */
export interface HonkeSigningKey {
  keyId: string;
  secret: string;
}

const API_KEYS_COLLECTION = 'apiKeys';

/**
 * 独自ドメイン受付の署名キーを解決する。
 * - 環境変数 HONKE_CUSTOM_DOMAIN_KEY_ID があれば、その ID の有効なキーを引く
 *   （本家が保持しているキー ID と同じものを指定する想定）。
 * - 未指定で有効なキーがちょうど1つだけならそれを使う。
 * - それ以外（0件・複数件で特定できない）は null（=未設定として扱う）。
 */
export async function resolveCustomDomainSigningKey(): Promise<HonkeSigningKey | null> {
  const specified = process.env.HONKE_CUSTOM_DOMAIN_KEY_ID;
  if (typeof specified === 'string' && specified !== '') {
    const key = await findActiveApiKey(specified);
    return key ? { keyId: key.id, secret: key.secret } : null;
  }
  const snap = await db
    .collection(API_KEYS_COLLECTION)
    .where('revoked', '==', false)
    .get();
  const usable = snap.docs
    .map((doc) => ({ keyId: doc.id, secret: doc.data().secret as unknown }))
    .filter(
      (entry): entry is HonkeSigningKey =>
        typeof entry.secret === 'string' && entry.secret !== '',
    );
  return usable.length === 1 ? usable[0] : null;
}

/** 署名ヘッダを組み立てる（純粋関数）。 */
export function buildCustomDomainHeaders(
  key: HonkeSigningKey,
  timestamp: string,
  rawBody: string,
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Event-Key-Id': key.keyId,
    'X-Event-Timestamp': timestamp,
    'X-Event-Signature': computeSignature(key.secret, timestamp, rawBody),
  };
}

export interface CustomDomainClientDeps {
  fetchFn?: typeof fetch;
  resolveKey?: () => Promise<HonkeSigningKey | null>;
  nowSeconds?: () => number;
  baseUrl?: string;
}

export type CustomDomainCallResult =
  | { ok: true; domain: CustomDomainInfo }
  | { ok: false; status: number; error: string; unconfigured?: boolean };

export type CustomDomainRemoveResult =
  | { ok: true; apiDeleted: boolean }
  | { ok: false; status: number; error: string; unconfigured?: boolean };

const UNCONFIGURED_ERROR =
  '本家連携キーが特定できないため、独自ドメインを利用できません';

function resolveDeps(deps: CustomDomainClientDeps): {
  fetchFn: typeof fetch;
  resolveKey: () => Promise<HonkeSigningKey | null>;
  nowSeconds: () => number;
  baseUrl: string;
} {
  return {
    fetchFn: deps.fetchFn ?? fetch,
    resolveKey: deps.resolveKey ?? resolveCustomDomainSigningKey,
    nowSeconds: deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000)),
    baseUrl: deps.baseUrl ?? HONKE_BASE_URL,
  };
}

async function callHonke(
  deps: CustomDomainClientDeps,
  method: 'POST' | 'GET' | 'DELETE',
  pathAndQuery: string,
  rawBody: string,
): Promise<{ status: number; data: Record<string, unknown> } | null> {
  const { fetchFn, resolveKey, nowSeconds, baseUrl } = resolveDeps(deps);
  const key = await resolveKey();
  if (!key) return null;
  const timestamp = String(nowSeconds());
  const res = await fetchFn(`${baseUrl}${pathAndQuery}`, {
    method,
    headers: buildCustomDomainHeaders(key, timestamp, rawBody),
    body: method === 'GET' ? undefined : rawBody,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

function toResult(
  call: { status: number; data: Record<string, unknown> } | null,
): CustomDomainCallResult {
  if (!call) {
    return { ok: false, status: 503, error: UNCONFIGURED_ERROR, unconfigured: true };
  }
  const domain = call.data.domain;
  if (
    call.status >= 200 &&
    call.status < 300 &&
    typeof domain === 'object' &&
    domain !== null
  ) {
    return { ok: true, domain: domain as unknown as CustomDomainInfo };
  }
  const error =
    typeof call.data.error === 'string' && call.data.error
      ? call.data.error
      : '本家へのリクエストに失敗しました';
  return { ok: false, status: call.status, error };
}

/** 独自ドメインを申請する（本家 POST /api/custom-domains）。 */
export async function applyCustomDomainToHonke(
  input: { siteId: string; hostname: string; ownerUid: string },
  deps: CustomDomainClientDeps = {},
): Promise<CustomDomainCallResult> {
  const rawBody = JSON.stringify({
    product: 'hatsumode',
    siteId: input.siteId,
    hostname: input.hostname,
    ownerUid: input.ownerUid,
  });
  return toResult(await callHonke(deps, 'POST', '/api/custom-domains', rawBody));
}

/** 独自ドメインの状態と DNS 案内を取得する（本家 GET /api/custom-domains）。 */
export async function fetchCustomDomainFromHonke(
  hostname: string,
  deps: CustomDomainClientDeps = {},
): Promise<CustomDomainCallResult> {
  const query = `?hostname=${encodeURIComponent(hostname)}`;
  return toResult(
    await callHonke(deps, 'GET', `/api/custom-domains${query}`, ''),
  );
}

/** 独自ドメインを解除する（本家 DELETE /api/custom-domains）。 */
export async function removeCustomDomainFromHonke(
  hostname: string,
  deps: CustomDomainClientDeps = {},
): Promise<CustomDomainRemoveResult> {
  const rawBody = JSON.stringify({ hostname });
  const call = await callHonke(deps, 'DELETE', '/api/custom-domains', rawBody);
  if (!call) {
    return { ok: false, status: 503, error: UNCONFIGURED_ERROR, unconfigured: true };
  }
  if (call.status >= 200 && call.status < 300 && call.data.ok === true) {
    return { ok: true, apiDeleted: call.data.apiDeleted === true };
  }
  const error =
    typeof call.data.error === 'string' && call.data.error
      ? call.data.error
      : '本家へのリクエストに失敗しました';
  return { ok: false, status: call.status, error };
}
