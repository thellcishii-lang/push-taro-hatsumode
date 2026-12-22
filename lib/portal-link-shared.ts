// lib/portal-link-shared.ts
// 共通ポータル（本家 push-taro.com の「Push-taro ポータル」）連携の共有定義。
//
// サーバー専用の送信・同期処理は lib/portal-link.ts に置く。ここには
// Firebase Admin や Node の crypto に触れない純粋関数だけを置き、
// 参拝者画面（クライアント）からもそのまま import できるようにする。
//
// 契約の正本は本家（push-taro リポジトリ）の lib/unified-portal.ts /
// lib/unified-portal-shared.ts:
// - 登録 API: POST https://push-taro.com/api/portal/link
//   ヘッダー x-portal-secret に製品ごとの共有シークレットを入れる。
//   body は { action, product, identityKey, destination? / destinationId? }。
// - 入口: GET https://push-taro.com/api/portal/session
//   ?link_product=<product>&link_key=<本人キー> で共通会員へ紐付けてから
//   /portal へ戻す。
// 個人情報（電話番号・メール）は渡さない。本人キーは端末認証の memberId
// （端末 uid の SHA-256 ハッシュ）そのもの。

/** 共通ポータルでの製品 ID（本家 PORTAL_PRODUCTS の 'hatsumode'） */
export const PORTAL_LINK_PRODUCT = 'hatsumode' as const;

export const PORTAL_LINK_API_URL = 'https://push-taro.com/api/portal/link';
/** 通知中継 API（マイポータルの購読へ同じ通知を届ける） */
export const PORTAL_NOTIFY_API_URL = 'https://push-taro.com/api/portal/notify';
export const PORTAL_SESSION_URL = 'https://push-taro.com/api/portal/session';
/** 共通ポータルの画面そのもの（マイポータルに戻る導線の飛び先） */
export const PORTAL_HOME_URL = 'https://push-taro.com/portal';

/** 登録 API の upsert で送る参加先タイル（本家 LinkRequestDestination と同形） */
export interface PortalLinkDestination {
  destinationId: string;
  name: string;
  iconUrl: string;
  themeColor: string | null;
  url: string;
  unreadCount: number;
  couponCount: number;
}

/** upsert のリクエストボディを組み立てる（純粋関数）。 */
export function buildUpsertLinkBody(
  identityKey: string,
  destination: PortalLinkDestination,
): Record<string, unknown> {
  return {
    action: 'upsert',
    product: PORTAL_LINK_PRODUCT,
    identityKey,
    destination: { ...destination },
  };
}

/**
 * ポータル統合コード発行のリクエストボディを組み立てる（純粋関数）。
 * 主案内の逆向き（2026-12-22）: このアプリ側でコードを発行し、
 * 残したいポータル（ホーム画面のマイポータル）の設定画面に
 * 貼ってもらう。貼った側の会員が残り、本人の会員が吸収される
 * （本家 lib/portal-merge-code.ts）。
 * 本人キーが未連携なら本家は会員を作らず code: 'not_linked' で弾く。
 */
export function buildMergeCodeIssueLinkBody(
  identityKey: string,
): Record<string, unknown> {
  return {
    action: 'merge-code-issue',
    product: PORTAL_LINK_PRODUCT,
    identityKey,
  };
}

/**
 * ポータル統合コード入力のリクエストボディを組み立てる（純粋関数）。
 * 従来の向き（予備）: 残したいポータルで発行したコードをこの
 * アプリで入力し、本人の会員をそちらへ統合する
 * （本家 lib/portal-merge-code.ts）。
 */
export function buildMergeCodeLinkBody(
  identityKey: string,
  code: string,
): Record<string, unknown> {
  return {
    action: 'merge-code',
    product: PORTAL_LINK_PRODUCT,
    identityKey,
    code,
  };
}

/** remove のリクエストボディを組み立てる（純粋関数）。 */
export function buildRemoveLinkBody(
  identityKey: string,
  destinationId: string,
): Record<string, unknown> {
  return {
    action: 'remove',
    product: PORTAL_LINK_PRODUCT,
    identityKey,
    destinationId,
  };
}

/**
 * 共通ポータルの入口 URL。本人の memberId を本人キーとして渡し、
 * 共通会員への紐付けまで済ませてからポータルを開く。
 *
 * addedDestinationId を渡すと「この参加先をマイポータルに追加した」
 * 遷移になる。本家は紐付け後にそのタイルが実際に会員へ入っている
 * ことを確認してから、ポータル画面へ追加完了の確認表示を渡す
 * （タイルが無ければ確認表示は出ない＝嘘の完了表示をしない）。
 */
export function unifiedPortalSessionUrl(
  identityKey: string,
  options?: { addedDestinationId?: string },
): string {
  const params = new URLSearchParams({
    link_product: PORTAL_LINK_PRODUCT,
    link_key: identityKey,
  });
  if (options?.addedDestinationId) {
    params.set('added_destination', options.addedDestinationId);
  }
  return `${PORTAL_SESSION_URL}?${params.toString()}`;
}

/**
 * この参加先がマイポータルへ追加済みか（純粋関数）。
 *
 * 正はサーバー側の購読者レコード:
 * - portalAddedAt … 本人が「マイポータルに追加」を押してタイル送信が
 *   成功した時刻（ISO 文字列）
 * - portalLinkSnapshot … タイル送信の控え。明示追加の形になる前に
 *   自動同期で既にタイルが入っている人は、控えがあれば追加済みとして
 *   扱う（既存の人のタイルを取り上げない）
 * どちらも無ければ未追加。端末側の保存（localStorage 等）では判定しない。
 */
export function isParticipationAddedToPortal(subscriber: {
  portalAddedAt?: unknown;
  portalLinkSnapshot?: unknown;
} | null | undefined): boolean {
  if (!subscriber) return false;
  if (
    typeof subscriber.portalAddedAt === 'string' &&
    subscriber.portalAddedAt.trim()
  ) {
    return true;
  }
  return parseBadgeSnapshot(subscriber.portalLinkSnapshot) !== null;
}

/** バッジ件数の控え（購読者レコードに保存するスナップショット） */
export interface PortalBadgeSnapshot {
  unreadCount: number;
  couponCount: number;
  /** 前回送ったタイルアイコン URL。旧控えには無い */
  iconUrl?: string;
  /** 最後に送信できた日（JST の YYYY-MM-DD）。旧控えには無い */
  syncedDate?: string;
}

/** Firestore のデータをバッジの控えに寄せる（欠けていたら null）。 */
export function parseBadgeSnapshot(
  value: unknown,
): PortalBadgeSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.unreadCount !== 'number' || typeof v.couponCount !== 'number') {
    return null;
  }
  return {
    unreadCount: v.unreadCount,
    couponCount: v.couponCount,
    ...(typeof v.iconUrl === 'string' ? { iconUrl: v.iconUrl } : {}),
    ...(typeof v.syncedDate === 'string' ? { syncedDate: v.syncedDate } : {}),
  };
}

/**
 * 前回送った件数から変わっているか（純粋関数）。控えが無ければ「変わった」扱い。
 * 件数が同じでも、前回送信日が今日（JST）でなければ送り直す。
 * ポータル側で会員の付け替え等が起きてタイルが移っていない場合でも、
 * 翌日には本人の画面を開いた時点でタイルが戻るようにするため。
 */
export function badgeSnapshotChanged(
  previous: PortalBadgeSnapshot | null,
  next: PortalBadgeSnapshot,
  todayJst?: string,
): boolean {
  if (!previous) return true;
  if (
    previous.unreadCount !== next.unreadCount ||
    previous.couponCount !== next.couponCount
  ) {
    return true;
  }
  // アイコンが変わったら件数が同じでも送り直す（旧控えは未設定扱い）
  if (next.iconUrl !== undefined && (previous.iconUrl ?? '') !== next.iconUrl) {
    return true;
  }
  if (todayJst && previous.syncedDate !== todayJst) return true;
  return false;
}

/** 通知中継で送る内容（本家 PortalNotifyRequest と同形） */
export interface PortalNotifyInput {
  title: string;
  body: string;
  /** 参加先ID（イベントID）。タップ先とポータル側ミュート判定に使う */
  destinationId?: string;
  iconUrl?: string;
}

/** 通知中継のリクエストボディを組み立てる（純粋関数）。 */
export function buildPortalNotifyBody(
  identityKey: string,
  input: PortalNotifyInput,
): Record<string, unknown> {
  return {
    product: PORTAL_LINK_PRODUCT,
    identityKey,
    title: input.title,
    body: input.body,
    ...(input.destinationId ? { destinationId: input.destinationId } : {}),
    ...(input.iconUrl ? { iconUrl: input.iconUrl } : {}),
  };
}

type FetchFn = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

/**
 * 通知中継 API へ POST する。シークレット未設定なら何もせず false。
 * 失敗しても例外は投げない（製品側の通知送信を止めないため）。
 */
export async function postPortalNotify(
  body: Record<string, unknown>,
  options?: { secret?: string | null; fetchFn?: FetchFn },
): Promise<boolean> {
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return false;
  const doFetch: FetchFn = options?.fetchFn ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(PORTAL_NOTIFY_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn('[portal-notify] 共通ポータルへの中継が失敗:', res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[portal-notify] 共通ポータルへの中継でエラー:', error);
    return false;
  }
}

/**
 * 登録 API へ POST する。シークレット未設定なら何もせず false
 * （連携の準備がまだの環境では完全に無動作にする）。
 * 失敗しても例外は投げない（呼び出し側の本処理を止めないため）。
 */
export async function postPortalLink(
  body: Record<string, unknown>,
  options?: { secret?: string | null; fetchFn?: FetchFn },
): Promise<boolean> {
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return false;
  const doFetch: FetchFn = options?.fetchFn ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(PORTAL_LINK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn('[portal-link] 共通ポータルへの送信が失敗:', res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[portal-link] 共通ポータルへの送信でエラー:', error);
    return false;
  }
}

type FetchJsonFn = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * 登録 API へ POST し、応答 JSON も返す（統合コード発行のように
 * 戻り値が要る場合用）。シークレット未設定・通信失敗では
 * { ok: false, status: 0, data: null }。例外は投げない。
 */
export async function postPortalLinkJson(
  body: Record<string, unknown>,
  options?: { secret?: string | null; fetchFn?: FetchJsonFn },
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const secret =
    options?.secret ??
    (typeof process !== 'undefined'
      ? process.env.PORTAL_LINK_SECRET?.trim() || null
      : null);
  if (!secret) return { ok: false, status: 0, data: null };
  const doFetch: FetchJsonFn =
    options?.fetchFn ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(PORTAL_LINK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-secret': secret,
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as
      | Record<string, unknown>
      | null;
    if (!res.ok) {
      console.warn('[portal-link] 共通ポータルへの送信が失敗:', res.status);
    }
    return { ok: res.ok, status: res.status, data };
  } catch (error) {
    console.warn('[portal-link] 共通ポータルへの送信でエラー:', error);
    return { ok: false, status: 0, data: null };
  }
}
