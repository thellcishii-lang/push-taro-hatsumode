// lib/custom-domain.ts
// 特設サイトの独自ドメイン（本家 push-taro.com の customDomains レジストリ）の
// 純粋ロジック。ホスト名の正規化・検証は本家 lib/custom-domains.ts と
// 一字一句そろえる（本家が最終判定するが、コンソール側でも同じ基準で
// 先に弾くことで、主催者にその場で理由を伝えられる）。
//
// 申請・状態確認・解除の実通信は lib/custom-domain-server.ts（サーバー専用）。
// ここは検証・整形・表示状態への変換だけを持つ。

/** 独自ドメインの状態（本家レジストリの status と同じ語彙）。 */
export type CustomDomainStatus = 'pending' | 'active' | 'disabled';

/** DNS 案内1件（本家が App Hosting API の requiredDnsUpdates を平坦化したもの）。 */
export interface CustomDomainDnsRecord {
  domainName: string;
  type: string;
  rdata: string;
  /** ADD=追加するレコード / REMOVE=削除するレコード */
  requiredAction: 'ADD' | 'REMOVE';
}

/** App Hosting 側の接続状態（本家が保持する apiStatus）。 */
export interface CustomDomainApiStatus {
  hostState: string;
  ownershipState: string;
  certState: string;
}

/** 本家 GET /api/custom-domains が返すドメイン情報（serializeDoc の形）。 */
export interface CustomDomainInfo {
  hostname: string;
  product: string | null;
  siteId: string | null;
  status: CustomDomainStatus | null;
  ownerUid: string | null;
  apiStatus: CustomDomainApiStatus | null;
  dnsRecords: CustomDomainDnsRecord[];
  lastError: string | null;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/**
 * ホスト名の正規化（本家 lib/custom-domains.ts の normalizeHostname と同一）。
 * 前後の空白除去 → 小文字化 → ポート除去（IPv6 リテラル対応）→ 末尾ドット除去。
 */
export function normalizeHostname(
  host: string | null | undefined,
): string | null {
  if (!host) return null;
  let h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    // IPv6 リテラル: [::1]:3000 → ::1
    const end = h.indexOf(']');
    if (end < 0) return null;
    h = h.slice(1, end);
  } else {
    h = h.split(':')[0];
  }
  h = h.replace(/\.$/, '');
  return h.length > 0 ? h : null;
}

/** 本家自身のホスト（独自ドメインとして登録できない）。本家 isDefaultHost と同一。 */
export function isDefaultHost(hostname: string): boolean {
  return (
    hostname === 'push-taro.com' ||
    hostname === 'www.push-taro.com' ||
    hostname.endsWith('.hosted.app') ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '::1'
  );
}

const HOSTNAME_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** 独自ドメインとして登録できるホスト名か（スキーム・パス・ポートなし、ドット必須）。本家と同一。 */
export function isValidHostname(hostname: string): boolean {
  if (hostname.length === 0 || hostname.length > 253) return false;
  if (!hostname.includes('.')) return false;
  return hostname.split('.').every((label) => HOSTNAME_LABEL.test(label));
}

/** 本家のドメインは登録できない（本家 isReservedHostname と同一）。 */
export function isReservedHostname(hostname: string): boolean {
  if (isDefaultHost(hostname)) return true;
  if (hostname === 'push-taro.com') return true;
  if (hostname.endsWith('.push-taro.com')) return true;
  return false;
}

/**
 * コンソール表示用の状態。
 * - active: 接続完了
 * - disabled: 解除済み
 * - error: 本家側でエラーが記録されている
 * - dns-wait: DNS レコードの案内が出ていて、主催者の DNS 設定待ち
 * - applying: 申請直後で、DNS 案内がまだ出ていない
 */
export type CustomDomainDisplayKind =
  | 'applying'
  | 'dns-wait'
  | 'active'
  | 'error'
  | 'disabled';

export function customDomainDisplayKind(
  domain: Pick<CustomDomainInfo, 'status' | 'dnsRecords' | 'lastError'>,
): CustomDomainDisplayKind {
  if (domain.status === 'disabled') return 'disabled';
  if (domain.status === 'active') return 'active';
  if (domain.lastError) return 'error';
  if (domain.dnsRecords.length > 0) return 'dns-wait';
  return 'applying';
}
