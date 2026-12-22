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
// - 参加先の追加は本人の1タップ（addParticipationToPortal）が起点。
//   未追加の人は自動同期せず、追加済みの人だけバッジ同期を続ける。
import { db } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, jstDateString, type EventConfig } from './event';
import { buildNotices, listCampaigns } from './event-push';
import { listClaimsByMember } from './event-coupon';
import { countUnreadNotices } from './portal';
import { eventVisitorUrl } from './app-origin';
import { resolveLocale } from './i18n';
import {
  badgeSnapshotChanged,
  buildMergeCodeIssueLinkBody,
  buildMergeCodeLinkBody,
  buildRemoveLinkBody,
  buildUpsertLinkBody,
  isParticipationAddedToPortal,
  parseBadgeSnapshot,
  postPortalLink,
  postPortalLinkJson,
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
  added: boolean;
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
    added: isParticipationAddedToPortal(sub),
  };
}

/**
 * この参加先がマイポータルへ追加済みかをサーバーの控えで判定する。
 * 購読者レコードが無い（未登録）場合は registered: false。
 * 画面の「マイポータルに追加／追加済み」表示の正はここ。
 */
export async function getPortalAddedState(
  eventId: string,
  memberId: string,
): Promise<{ registered: boolean; added: boolean }> {
  const snap = await subscriberRef(eventId, memberId).get();
  if (!snap.exists) return { registered: false, added: false };
  return {
    registered: true,
    added: isParticipationAddedToPortal(snap.data() ?? {}),
  };
}

export type PortalAddResult =
  | 'added'
  | 'already-added'
  | 'not-registered'
  | 'failed';

/**
 * 本人の参加先タイルを共通ポータルへ同期する。
 *
 * 追加は本人の1タップ（「マイポータルに追加」）が起点:
 * - 未追加の人は、登録・画面を開くたびの自動同期ではタイルを送らない。
 *   explicitAdd（追加ボタンの明示操作）のときだけ送り、送信成功後に
 *   portalAddedAt を控える。
 * - 追加済みの人（portalAddedAt あり、または自動同期時代の控え
 *   portalLinkSnapshot あり）は従来どおり自動でバッジ同期する。
 * 件数が前回の控えから変わっておらず、今日すでに送れている場合は
 * 送らない（force で常時送る）。件数が同じでも日が変われば送り直す。
 * 送信できたら控えを購読者レコードへ書き戻す。戻り値は送信したかどうか。
 */
export async function syncUnifiedPortalTile(
  event: EventConfig,
  memberId: string,
  options?: { force?: boolean; explicitAdd?: boolean },
): Promise<boolean> {
  const result = await syncPortalTileInternal(event, memberId, options);
  return result.sent;
}

/**
 * 「マイポータルに追加」の明示操作。タイルを本家へ送り、成功したら
 * 追加済みの控え（portalAddedAt）を残す。既に追加済みでも送り直す
 * （タイルがポータル側で欠けていた場合の自己修復を兼ねる）。
 */
export async function addParticipationToPortal(
  event: EventConfig,
  memberId: string,
): Promise<PortalAddResult> {
  const result = await syncPortalTileInternal(event, memberId, {
    force: true,
    explicitAdd: true,
  });
  if (result.status === 'not-registered') return 'not-registered';
  if (!result.sent) return 'failed';
  return result.wasAdded ? 'already-added' : 'added';
}

export type PortalMergeCodeResult =
  | 'merged'
  | 'not-registered'
  | 'wrong-direction'
  | 'failed';

export type PortalMergeCodeIssueResult =
  | { status: 'issued'; code: string; expiresAt: string }
  | { status: 'not-registered' }
  | { status: 'not-linked' }
  | { status: 'failed' };

/**
 * ポータル統合コードをこのアプリ側で発行する（主案内の逆向き）。
 *
 * 起きる場面: ホーム画面のマイポータルと、このアプリの参加先が
 * 指す共通会員が分かれてしまった場合。ここで表示したコードを
 * ホーム画面のマイポータルの設定（「ポータルをまとめる」）に
 * 貼ってもらうと、貼った側＝ホーム画面のポータルの会員が残り、
 * 本人の会員（タイル・本人キーの索引）がそちらへ吸収される。
 * ホーム画面のアイコンがそのまま正しくなる。
 *
 * 本人キーが本家側で未連携なら not-linked（会員は作られない）。
 * 先に「マイポータルに追加」してもらう案内を出すこと。
 * 統合がポータル側で完了した後は、タイルも索引も残った側へ
 * 移っているため、このアプリ側の追加済み表示（portalAddedAt /
 * portalLinkSnapshot の控え）はそのまま正しく、次回のタイル同期
 * （日次再送・バッジ変化時）は本人キーの索引経由で残った側へ
 * 送られる。控えが同日・同件数で再送を止めても、タイル自体は
 * 統合で移っているため欠けない。
 */
export async function issuePortalMergeCode(
  event: EventConfig,
  memberId: string,
): Promise<PortalMergeCodeIssueResult> {
  if (!isPortalLinkEnabled()) return { status: 'failed' };
  const state = await getPortalAddedState(event.id, memberId);
  if (!state.registered) return { status: 'not-registered' };
  const res = await postPortalLinkJson(buildMergeCodeIssueLinkBody(memberId));
  if (!res.ok) {
    if (res.data?.code === 'not_linked') return { status: 'not-linked' };
    return { status: 'failed' };
  }
  const code = typeof res.data?.code === 'string' ? res.data.code : '';
  const expiresAt =
    typeof res.data?.expiresAt === 'string' ? res.data.expiresAt : '';
  if (!code) return { status: 'failed' };
  return { status: 'issued', code, expiresAt };
}

/**
 * ポータル統合コードを本家へ送り、本人の会員をコード発行側の
 * ポータルへ統合する。
 *
 * 従来の向き（予備）: 残したいポータルの設定画面で発行したコードを
 * ここで入力すると、タイル・通知・チャット集約の宛先がそちらへ寄る。
 * 主案内は逆向き（issuePortalMergeCode でここから発行し、
 * ホーム画面のポータルに貼る）。このアプリで発行したコードが
 * ここに入力された場合は本家が wrong_direction で弾くので、
 * その旨を返してポータル側への貼り直しを案内する（コードは
 * 使用済みにならない）。
 *
 * 統合後はタイルを明示追加として送り直す。統合でタイルが移っていても
 * 送り直しは上書きで無害で、未追加だった人のタイルも統合先へ入る
 * （「追加済み」の表示と、実際に開くポータルの中身を一致させる）。
 */
export async function redeemPortalMergeCode(
  event: EventConfig,
  memberId: string,
  code: string,
): Promise<PortalMergeCodeResult> {
  if (!isPortalLinkEnabled()) return 'failed';
  const state = await getPortalAddedState(event.id, memberId);
  if (!state.registered) return 'not-registered';
  const res = await postPortalLinkJson(buildMergeCodeLinkBody(memberId, code));
  if (!res.ok) {
    return res.data?.code === 'wrong_direction' ? 'wrong-direction' : 'failed';
  }
  // 統合自体は完了している。タイル送り直しはベストエフォート
  // （失敗しても次回画面を開いたときの日次再送で戻る。ここで失敗と
  //   言うと、使用済みコードの再入力を促してしまう）。
  await syncPortalTileInternal(event, memberId, {
    force: true,
    explicitAdd: true,
  }).catch(() => null);
  return 'merged';
}

async function syncPortalTileInternal(
  event: EventConfig,
  memberId: string,
  options?: { force?: boolean; explicitAdd?: boolean },
): Promise<{
  sent: boolean;
  wasAdded: boolean;
  status: 'sent' | 'unchanged' | 'not-registered' | 'failed';
}> {
  if (!isPortalLinkEnabled()) {
    return { sent: false, wasAdded: false, status: 'failed' };
  }
  try {
    const read = await readMemberBadges(event, memberId);
    if (!read) {
      return { sent: false, wasAdded: false, status: 'not-registered' };
    }
    // 未追加の人は自動同期しない（追加は本人の1タップから）
    if (!read.added && !options?.explicitAdd) {
      return { sent: false, wasAdded: false, status: 'unchanged' };
    }
    const todayJst = jstDateString(new Date());
    if (
      !options?.force &&
      !options?.explicitAdd &&
      !badgeSnapshotChanged(read.previous, read.badges, todayJst)
    ) {
      return { sent: false, wasAdded: read.added, status: 'unchanged' };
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
    if (!sent) {
      return { sent: false, wasAdded: read.added, status: 'failed' };
    }
    await subscriberRef(event.id, memberId)
      .update({
        portalLinkSnapshot: {
          ...read.badges,
          iconUrl: event.appIconUrl ?? '',
          syncedDate: todayJst,
        },
        // 明示追加の控え。送信が成功したときだけ付ける
        // （付ける前に失敗したら「追加済み」と嘘をつかないため）。
        ...(options?.explicitAdd && !read.added
          ? { portalAddedAt: new Date().toISOString() }
          : {}),
      })
      .catch((error) =>
        console.warn('[portal-link] バッジ控えの保存に失敗:', error),
      );
    return { sent: true, wasAdded: read.added, status: 'sent' };
  } catch (error) {
    console.warn('[portal-link] 共通ポータルへの同期に失敗:', error);
    return { sent: false, wasAdded: false, status: 'failed' };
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
