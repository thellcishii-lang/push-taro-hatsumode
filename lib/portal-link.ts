// lib/portal-link.ts
// 共通ポータル（本家 push-taro.com の「Push-taro ポータル」）へ、このアプリの
// 参加先タイルを連携するサーバー側ヘルパー。
//
// - 送信先は本家の登録 API（POST /api/portal/link）。認証は製品ごとの
//   共有シークレット（環境変数 PORTAL_LINK_SECRET、本家側では
//   PORTAL_LINK_SECRET_HATSUMODE と対になる値）。
// - シークレットは別途プロビジョニングされる前提で、未設定の間は
//   全ての関数が読み取りすらせずに無動作で戻る（既存の動きを一切変えない）。
// - 失敗しても例外は投げない。登録・閲覧・終了処理といった本処理を
//   共通ポータル側の都合で止めないため、呼び出し側はベストエフォートで使う。
// - 件数の算出はアプリ内ポータル（app/api/portal/home）と同じ規則:
//   未読 = 最終確認時刻より後のお知らせ、クーポン = 取得済み（claimed）の件数。
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, jstDateString, type EventConfig } from './event';
import { buildNotices, listCampaigns } from './event-push';
import { listClaimsByMember } from './event-coupon';
import { countUnreadNotices } from './portal';
import { eventVisitorUrl } from './app-origin';
import { resolveLocale } from './i18n';
import {
  badgeSnapshotChanged,
  buildRemoveLinkBody,
  buildUpsertLinkBody,
  parseBadgeSnapshot,
  postPortalLink,
  type PortalBadgeSnapshot,
  type PortalLinkDestination,
} from './portal-link-shared';

export * from './portal-link-shared';

/** 連携が有効か（シークレット設定済みか）。未設定なら全ヘルパーが無動作。 */
export function isPortalLinkEnabled(): boolean {
  return Boolean(process.env.PORTAL_LINK_SECRET?.trim());
}

/** 参加先タイルの控えを登録・更新する（バッジ件数の同期もここ）。 */
export async function upsertUnifiedPortalDestination(
  identityKey: string,
  destination: PortalLinkDestination,
): Promise<boolean> {
  return postPortalLink(buildUpsertLinkBody(identityKey, destination));
}

/** 参加先タイルの控えを消す（イベント終了時のタイル削除もここ）。 */
export async function removeUnifiedPortalDestination(
  identityKey: string,
  destinationId: string,
): Promise<boolean> {
  return postPortalLink(buildRemoveLinkBody(identityKey, destinationId));
}

function subscriberRef(eventId: string, memberId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
}

/**
 * 本人のバッジ件数と、前回送信した控えを読む。
 * 購読者レコードが無い（未登録・リセット済み）場合は null。
 */
async function readMemberBadges(
  event: EventConfig,
  memberId: string,
): Promise<{
  badges: PortalBadgeSnapshot;
  previous: PortalBadgeSnapshot | null;
} | null> {
  const snap = await subscriberRef(event.id, memberId).get();
  if (!snap.exists) return null;
  const sub = snap.data() ?? {};
  const locale = resolveLocale(sub.lang, event.defaultLocale);
  const campaigns = await listCampaigns(event.id);
  const notices = buildNotices(campaigns, locale, event.defaultLocale);
  const lastSeenAt =
    typeof sub.lastNoticeSeenAt === 'string' ? sub.lastNoticeSeenAt : null;
  const unreadCount = countUnreadNotices(notices, lastSeenAt);
  const claims = await listClaimsByMember(event.id, memberId);
  const couponCount = claims.filter((c) => c.status === 'claimed').length;
  return {
    badges: { unreadCount, couponCount, iconUrl: event.appIconUrl ?? '' },
    previous: parseBadgeSnapshot(sub.portalLinkSnapshot),
  };
}

/**
 * 本人の参加先タイルを共通ポータルへ同期する。
 * 件数が前回の控えから変わっておらず、今日すでに送れている場合は
 * 送らない（force で常時送る）。件数が同じでも日が変われば送り直す。
 * 送信できたら控えを購読者レコードへ書き戻す。戻り値は送信したかどうか。
 */
export async function syncUnifiedPortalTile(
  event: EventConfig,
  memberId: string,
  options?: { force?: boolean },
): Promise<boolean> {
  if (!isPortalLinkEnabled()) return false;
  try {
    const read = await readMemberBadges(event, memberId);
    if (!read) return false;
    const todayJst = jstDateString(new Date());
    if (
      !options?.force &&
      !badgeSnapshotChanged(read.previous, read.badges, todayJst)
    ) {
      return false;
    }
    const sent = await upsertUnifiedPortalDestination(memberId, {
      destinationId: event.id,
      name: event.name,
      // タイルのアイコンは主催者が設定したアプリ用アイコン（参拝者
      // ページのホーム画面アイコンと同じ画像）。未設定なら空で、
      // ポータル側は文字タイルになる。
      iconUrl: event.appIconUrl ?? '',
      themeColor: event.siteSettings?.themeColor ?? null,
      url: eventVisitorUrl(event.id),
      unreadCount: read.badges.unreadCount,
      couponCount: read.badges.couponCount,
    });
    if (!sent) return false;
    await subscriberRef(event.id, memberId)
      .update({
        portalLinkSnapshot: {
          ...read.badges,
          iconUrl: event.appIconUrl ?? '',
          syncedDate: todayJst,
        },
      })
      .catch((error) =>
        console.warn('[portal-link] バッジ控えの保存に失敗:', error),
      );
    return true;
  } catch (error) {
    console.warn('[portal-link] 共通ポータルへの同期に失敗:', error);
    return false;
  }
}

const MEMBER_ID_PAGE_SIZE = 450;
const REMOVE_CONCURRENCY = 20;

/**
 * 終了処理用: そのイベントの参加者全員のタイルを共通ポータルから消す。
 * 本人キーは members サブコレクションのドキュメント ID（= memberId）。
 * 消去本体の前に呼ぶ前提で、削除予算の範囲でページングして集める
 * （残りは次の tick の終了処理で続きを消す。再送しても冪等）。
 * 戻り値は remove を送った件数。
 */
export async function removeEventFromUnifiedPortal(
  eventId: string,
  options?: { limit?: number },
): Promise<number> {
  if (!isPortalLinkEnabled()) return 0;
  try {
    const limit = options?.limit ?? Number.MAX_SAFE_INTEGER;
    const membersRef = db
      .collection('events')
      .doc(eventId)
      .collection(EVENT_SUBCOLLECTIONS.members);
    const memberIds: string[] = [];
    let lastId: string | null = null;
    while (memberIds.length < limit) {
      const pageSize = Math.min(MEMBER_ID_PAGE_SIZE, limit - memberIds.length);
      let query = membersRef.orderBy('__name__').limit(pageSize);
      if (lastId) query = query.startAfter(lastId);
      const snap = await query.get();
      if (snap.empty) break;
      for (const doc of snap.docs) memberIds.push(doc.id);
      lastId = snap.docs[snap.docs.length - 1].id;
      if (snap.size < pageSize) break;
    }
    let sent = 0;
    for (let i = 0; i < memberIds.length; i += REMOVE_CONCURRENCY) {
      const chunk = memberIds.slice(i, i + REMOVE_CONCURRENCY);
      const results = await Promise.all(
        chunk.map((memberId) =>
          removeUnifiedPortalDestination(memberId, eventId),
        ),
      );
      sent += results.filter(Boolean).length;
    }
    return sent;
  } catch (error) {
    console.warn('[portal-link] 共通ポータルからの参加先削除に失敗:', error);
    return 0;
  }
}
