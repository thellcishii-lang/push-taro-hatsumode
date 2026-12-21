// lib/event-reset.ts
// イベントの日次リセットと終了処理（登録情報消去）の実行処理。
//
// 干渉させないためのポイント:
// - 日次リセットの削除対象は events/{eventId} 配下のサブコレクションだけ。他イベントには一切触れない。
// - 終了処理（最終消去）では加えて、行事予定（schedule サブコレクション）と
//   おみくじ抽選記録（トップレベルの omikujiDraws、そのイベント分だけ）、
//   ガチャ抽選記録と当選数カウンタ（gachaDraws / gachaPrizeCounts）も消す。
// - チャットは終了処理でも全消しの例外がある: ポータル連携済みの本人の
//   問い合わせチャットは消さず、トップレベルの portalChatThreads へ
//   写して残す（チャットはポータルに残す決定。lib/portal-chat-archive.ts）。
//   保持が済むまではスレッドの消去を始めない。
//   どちらも日次リセットでは絶対に消さない: 行事予定は複数日にまたがり、
//   抽選記録は「期間中1回だけ」を守る台帳だからである。
// - 削除は小さなバッチで刻み、1回の実行には上限（予算）を設ける。
//   予算を使い切ったら途中でも戻り、次の tick で「残り」から自然に再開される
//   （消えたドキュメントは二度と対象にならないため、状態を持たなくても再開可能で冪等）。
// - 完了の記録（lastResetDate / finalizedAt）は、全対象が空になってからだけ付ける。
// - 購読者を消すときは、先にその端末トークンを言語別 FCM トピックから外す。
//   トピック購読は Firestore の外（FCM 側）にあるため、ドキュメントを消すだけでは
//   配信の宛先が残り、日次リセット後もプッシュが届き続けてしまう。
import { db, messaging } from './firebase-admin';
import {
  EVENT_SUBCOLLECTIONS,
  EventConfig,
  EventResetMode,
  EventSubcollection,
  jstDateString,
  localeTopic,
  resetDateKeyFor,
} from './event';
import { normalizeLocale, type Locale } from './i18n';
import { subscriberTokens } from './event-register';
import { updateEvent } from './event-store';
import {
  buildAndPersistFinalReport,
  ensureReportBackup,
  snapshotDailyStats,
} from './event-report';
import { trySendFinalReportEmail } from './event-report-send';
import { findOrganizerByOwnerUid } from './organizers';
import { cancelEventSubscriptionsForFinalization } from './event-billing';
import { removeEventFromUnifiedPortal } from './portal-link';
import { archivePortalLinkedEventChats } from './portal-chat-archive';
import { SCHEDULE_SUBCOLLECTION } from './event-schedule';
import {
  CHAT_THREADS_COLLECTION,
  OPEN_CHAT_MESSAGES_COLLECTION,
} from './event-chat';
import { OMIKUJI_DRAWS_COLLECTION } from './event-omikuji';
import {
  GACHA_DRAWS_COLLECTION,
  GACHA_PRIZE_COUNTS_COLLECTION,
} from './event-gacha';

export { EVENT_SUBCOLLECTIONS };
export type { EventSubcollection };

const ALL_SUBCOLLECTIONS: EventSubcollection[] = [
  EVENT_SUBCOLLECTIONS.subscribers,
  EVENT_SUBCOLLECTIONS.members,
  EVENT_SUBCOLLECTIONS.claims,
  EVENT_SUBCOLLECTIONS.redemptions,
];

/** リセット種別ごとに消すサブコレクションを決める（純粋関数・テスト対象） */
export function resetTargets(
  mode: EventResetMode,
  kind: 'daily' | 'finalize',
): EventSubcollection[] {
  if (kind === 'finalize') return [...ALL_SUBCOLLECTIONS];
  // 日次リセットではプッシュ購読（subscribers）を消さない。購読を消すと
  // FCMトピック所属も一緒に解除され、アプリを閉じている間に送られた
  // プッシュが届かなくなる（開き直したときに付け直されるまでの間、
  // 購読そのものが存在しないため）。購読の解除は、本人の通知オフ・
  // Authenticator引き継ぎ（旧端末）・終了処理・無効トークンの整理でのみ行う。
  // none: 日次リセットはしない（isResetDue が常に false になるのが本線で、
  // ここは直接呼ばれた場合の防御）。消去は終了処理でのみ行う。
  if (mode === 'none') return [];
  if (mode === 'full-daily') {
    return [
      EVENT_SUBCOLLECTIONS.members,
      EVENT_SUBCOLLECTIONS.claims,
      EVENT_SUBCOLLECTIONS.redemptions,
    ];
  }
  // keep-phones: 端末情報・取得・消込記録・購読のいずれも日次では消さない
  return [];
}

/** Firestore のバッチ上限（500）に対する安全側のチャンクサイズ。push-job.ts と同じ値。 */
const DELETE_CHUNK_SIZE = 450;

/**
 * 1回の実行で消すドキュメント数の上限。超えた分は次の tick で続きを消す。
 * 初詣は登録者数が数十万人規模になりうるため、EVENT時代の 20,000 から
 * 100,000 に引き上げた（15分間隔の tick で 1日数百万件まで処理できる）。
 */
export const DEFAULT_DELETE_BUDGET = 100_000;

/**
 * 削除予算を決める（純粋関数）。明示指定があればそれを使い、無ければ
 * 環境変数 EVENT_RESET_DELETE_BUDGET（正の整数）→ 既定値の順で決める。
 */
export function resolveDeleteBudget(budget?: number): number {
  if (budget !== undefined) return budget;
  const fromEnv = Number(process.env.EVENT_RESET_DELETE_BUDGET);
  return Number.isFinite(fromEnv) && fromEnv > 0
    ? Math.floor(fromEnv)
    : DEFAULT_DELETE_BUDGET;
}

interface DrainResult {
  deleted: number;
  /** 予算を使い切り、まだ残っている可能性がある場合は true */
  exhausted: boolean;
}

/**
 * コレクションを先頭からチャンク削除する。
 * 削除済みのドキュメントは再び現れないため、途中終了しても次回は続きから進む。
 */
async function drainCollection(
  collectionRef: FirebaseFirestore.Query,
  budget: number,
): Promise<DrainResult> {
  let deleted = 0;
  while (deleted < budget) {
    const limit = Math.min(DELETE_CHUNK_SIZE, budget - deleted);
    const snap = await collectionRef.limit(limit).get();
    if (snap.empty) return { deleted, exhausted: false };
    const batch = db.batch();
    snap.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < limit) return { deleted, exhausted: false };
  }
  return { deleted, exhausted: true };
}

/**
 * チャットのスレッドを配下の発言ごとチャンク削除する。
 * スレッドドキュメントの削除だけでは messages サブコレクションが
 * 残るため、recursiveDelete で配下ごと消す（無い環境ではドキュメント
 * 削除に倒す）。件数はスレッド数で数える。
 */
async function drainChatThreads(
  eventId: string,
  budget: number,
): Promise<DrainResult> {
  const ref = db
    .collection('events')
    .doc(eventId)
    .collection(CHAT_THREADS_COLLECTION);
  let deleted = 0;
  while (deleted < budget) {
    const limit = Math.min(DELETE_CHUNK_SIZE, budget - deleted);
    const snap = await ref.limit(limit).get();
    if (snap.empty) return { deleted, exhausted: false };
    const recursiveDelete = (
      db as unknown as {
        recursiveDelete?: (
          ref: FirebaseFirestore.DocumentReference,
        ) => Promise<void>;
      }
    ).recursiveDelete;
    for (const doc of snap.docs) {
      if (recursiveDelete) {
        await recursiveDelete(doc.ref);
      } else {
        await doc.ref.delete();
      }
    }
    deleted += snap.size;
    if (snap.size < limit) return { deleted, exhausted: false };
  }
  return { deleted, exhausted: true };
}

/**
 * 購読者ドキュメント群から、言語別トピック解除用のトークンを組み立てる（純関数）。
 * トークンを持たないドキュメントは対象外。言語は保存時に正規化されている前提で、
 * 念のため normalizeLocale で寄せる。
 */
export function groupSubscriberTokensByLocale(
  docs: Array<Record<string, unknown>>,
): Map<Locale, string[]> {
  const byLocale = new Map<Locale, string[]>();
  for (const data of docs) {
    // 開く場所ごとの複数トークンをすべて対象にする（旧形式の単一分も含む）
    const tokens = subscriberTokens(data);
    if (tokens.length === 0) continue;
    const locale = normalizeLocale(data.lang);
    const list = byLocale.get(locale) ?? [];
    list.push(...tokens);
    byLocale.set(locale, list);
  }
  return byLocale;
}

/**
 * 購読者コレクション専用のチャンク削除。
 * チャンクごとに「トピック解除 → ドキュメント削除」の順で処理する
 * （削除が先だとトークンを失い、二度と解除できなくなる）。
 * トピック解除はベストエフォート: 失敗しても削除は進める
 * （リセットが止まる方が困る。失敗はログに残す）。
 */
async function drainSubscribers(
  collectionRef: FirebaseFirestore.CollectionReference,
  eventId: string,
  budget: number,
): Promise<DrainResult> {
  let deleted = 0;
  while (deleted < budget) {
    const limit = Math.min(DELETE_CHUNK_SIZE, budget - deleted);
    const snap = await collectionRef.limit(limit).get();
    if (snap.empty) return { deleted, exhausted: false };
    const byLocale = groupSubscriberTokensByLocale(
      snap.docs.map((doc) => doc.data() as Record<string, unknown>),
    );
    for (const [locale, tokens] of byLocale) {
      try {
        await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
      } catch (error) {
        console.warn('[EVENT] FCMトピック解除をスキップ:', error);
      }
    }
    const batch = db.batch();
    snap.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < limit) return { deleted, exhausted: false };
  }
  return { deleted, exhausted: true };
}

export interface EventResetResult {
  eventId: string;
  kind: 'daily' | 'finalize';
  /** 全対象を消し終えたかどうか。false の場合は次の tick で継続される */
  completed: boolean;
  deletedByCollection: Partial<Record<EventSubcollection, number>>;
  /**
   * 終了処理での出店者課金の自動解約の結果（終了処理のときだけ）。
   * オプション OFF・対象なしの場合は undefined。
   */
  billingAutoCancel?: { canceledCount: number; failedCount: number };
  /** 終了処理で消した行事予定（schedule）の件数（終了処理のときだけ）。 */
  deletedScheduleCount?: number;
  /** 終了処理で消したおみくじ抽選記録の件数（終了処理のときだけ）。 */
  deletedOmikujiDrawCount?: number;
  /** 終了処理で消したガチャ抽選記録の件数（終了処理のときだけ）。 */
  deletedGachaDrawCount?: number;
  /**
   * 消したチャットの件数（スレッド＋オープンチャットの発言）。
   * 終了処理と full-daily の日次リセットでのみ消す（keep-phones では
   * 端末情報が残るため会話も残す。none は日次リセット自体をしない）。
   */
  deletedChatCount?: number;
  /**
   * 終了処理で消さずに保持したチャットの件数（スレッド数）。
   * ポータル連携済みの本人の問い合わせチャットは、全消しでも消さず
   * トップレベルの portalChatThreads へ写して残す（終了処理のときだけ。
   * 詳細は lib/portal-chat-archive.ts）。
   */
  archivedChatCount?: number;
}

async function executeClear(
  event: EventConfig,
  kind: 'daily' | 'finalize',
  budget: number,
): Promise<EventResetResult> {
  const targets = resetTargets(event.resetMode, kind);
  const deletedByCollection: EventResetResult['deletedByCollection'] = {};
  let remainingBudget = budget;
  let completed = true;

  for (const name of targets) {
    if (remainingBudget <= 0) {
      completed = false;
      break;
    }
    const ref = db
      .collection('events')
      .doc(event.id)
      .collection(name);
    const result =
      name === EVENT_SUBCOLLECTIONS.subscribers
        ? await drainSubscribers(ref, event.id, remainingBudget)
        : await drainCollection(ref, remainingBudget);
    deletedByCollection[name] = result.deleted;
    remainingBudget -= result.deleted;
    if (result.exhausted) completed = false;
  }

  // チャット（スレッド＋配下の発言、オープンチャットの発言）は
  // 参拝者の端末キーに紐づくデータなので、端末情報を消すタイミング
  // （終了処理と full-daily の日次リセット）で一緒に消す。
  // keep-phones では端末情報が残るため会話も残す。
  // ただし終了処理では、消す前にポータル連携済みの本人の問い合わせ
  // チャットだけは消さずに保持する（チャットはポータルに残す決定。
  // lib/portal-chat-archive.ts）。保持が終わっていない間はスレッドを
  // 消し始めない（消してからでは保持できないため）。日次リセットは
  // 従来どおり保持しない（対象はイベント終了時のみ）。
  let deletedChatCount = 0;
  let archivedChatCount = 0;
  const shouldWipeChat =
    kind === 'finalize' || event.resetMode === 'full-daily';
  if (shouldWipeChat) {
    let archiveSettled = true;
    if (kind === 'finalize') {
      if (remainingBudget <= 0) {
        completed = false;
        archiveSettled = false;
      } else {
        const archiveResult = await archivePortalLinkedEventChats(
          event,
          remainingBudget,
        );
        archivedChatCount = archiveResult.archived;
        remainingBudget -= archiveResult.archived;
        if (archiveResult.exhausted) {
          completed = false;
          archiveSettled = false;
        }
      }
    }
    if (archiveSettled) {
      if (remainingBudget <= 0) {
        completed = false;
      } else {
        const threadsResult = await drainChatThreads(
          event.id,
          remainingBudget,
        );
        deletedChatCount += threadsResult.deleted;
        remainingBudget -= threadsResult.deleted;
        if (threadsResult.exhausted) completed = false;
      }
      if (remainingBudget <= 0) {
        completed = false;
      } else {
        const openRef = db
          .collection('events')
          .doc(event.id)
          .collection(OPEN_CHAT_MESSAGES_COLLECTION);
        const openResult = await drainCollection(openRef, remainingBudget);
        deletedChatCount += openResult.deleted;
        remainingBudget -= openResult.deleted;
        if (openResult.exhausted) completed = false;
      }
    }
  }

  if (kind !== 'finalize') {
    return {
      eventId: event.id,
      kind,
      completed,
      deletedByCollection,
      deletedChatCount,
    };
  }

  // 終了処理の追加対象（日次リセットでは絶対に消さない）:
  // 行事予定（schedule サブコレクション）と、おみくじ抽選記録
  // （トップレベルの omikujiDraws のうち、このイベント分だけ）、
  // ガチャ抽選記録（gachaDraws のうち、このイベント分だけ）と
  // 当選数カウンタ（gachaPrizeCounts のこのイベントのドキュメント）。
  // 予算が尽きていたら未完了として次の tick で続きを消す。
  let deletedScheduleCount = 0;
  let deletedOmikujiDrawCount = 0;
  let deletedGachaDrawCount = 0;
  if (remainingBudget <= 0) {
    completed = false;
  } else {
    const scheduleRef = db
      .collection('events')
      .doc(event.id)
      .collection(SCHEDULE_SUBCOLLECTION);
    const scheduleResult = await drainCollection(scheduleRef, remainingBudget);
    deletedScheduleCount = scheduleResult.deleted;
    remainingBudget -= scheduleResult.deleted;
    if (scheduleResult.exhausted) completed = false;
  }
  if (remainingBudget <= 0) {
    completed = false;
  } else {
    const drawsQuery = db
      .collection(OMIKUJI_DRAWS_COLLECTION)
      .where('eventId', '==', event.id);
    const drawsResult = await drainCollection(drawsQuery, remainingBudget);
    deletedOmikujiDrawCount = drawsResult.deleted;
    remainingBudget -= drawsResult.deleted;
    if (drawsResult.exhausted) completed = false;
  }
  if (remainingBudget <= 0) {
    completed = false;
  } else {
    const gachaQuery = db
      .collection(GACHA_DRAWS_COLLECTION)
      .where('eventId', '==', event.id);
    const gachaResult = await drainCollection(gachaQuery, remainingBudget);
    deletedGachaDrawCount = gachaResult.deleted;
    if (gachaResult.exhausted) {
      completed = false;
    } else {
      // 当選数カウンタはイベントに1ドキュメントだけ。抽選記録を消し
      // 終えたときに合わせて消す（残すと次シーズンの同IDイベントに
      // 数字が漏れるため、必ずセットで消す）。
      await db
        .collection(GACHA_PRIZE_COUNTS_COLLECTION)
        .doc(event.id)
        .delete();
    }
  }

  return {
    eventId: event.id,
    kind,
    completed,
    deletedByCollection,
    deletedScheduleCount,
    deletedOmikujiDrawCount,
    deletedGachaDrawCount,
    deletedChatCount,
    archivedChatCount,
  };
}

/**
 * 日次リセットを実行する。
 *
 * 消す前に必ず、その時点の件数を日次スナップショットとして保存する。
 * スナップショットに失敗したら例外となり、削除は一切実行されない
 * （呼び出し側が記録し、次の tick で再試行する。消去より保全を優先）。
 * 完了した場合のみ lastResetDate を対象日（resetDateKeyFor）に進める
 * （未完了なら isResetDue が true のまま残り、次の tick で継続される）。
 * 年越しの前倒し実行（12月31日 21:00）では対象日が翌1月1日になるため、
 * lastResetDate には 1月1日が記録され、元日当日の二重実行を防ぐ。
 * スナップショットは従来どおり実行時点の日付で取る。
 */
export async function executeEventReset(
  event: EventConfig,
  now: Date,
  budget: number = resolveDeleteBudget(),
): Promise<EventResetResult> {
  const dateKey = resetDateKeyFor(event, now) ?? jstDateString(now);
  await snapshotDailyStats(event, now);
  const result = await executeClear(event, 'daily', budget);
  if (result.completed) {
    await updateEvent(event.id, { lastResetDate: dateKey });
  }
  return result;
}

/**
 * 終了処理を実行する。順序は厳密に「集計 → 保存 → バックアップ → 送信 → 削除」:
 * 1. 最終レポートを集計して event_reports に保存する。失敗したら例外となり削除しない。
 * 2. 運営用バックアップを削除対象の外に取る（保持日数はイベント＝契約ごとに設定、既定30日）。
 *    失敗したら例外となり削除しない。バックアップは期限を過ぎたら tick が自動消去する。
 * 3. レポートのメール送信を試みる。失敗してもレポートとバックアップは保存済みなので、
 *    tick の再送スイープと管理画面からの再送で何度でも送り直せる（削除はブロックしない）。
 * 4. 出店者課金オプションが有効なら、そのイベントの月額サブスクリプションを
 *    主催者の Stripe で自動解約する（ベストエフォート。失敗しても続行する）。
 * 5. 登録情報を含む全対象を削除する（行事予定・おみくじ抽選記録・
 *    ガチャ抽選記録と当選数カウンタを含む）。
 *    消し終えた場合のみ finalizedAt と status='ended' を記録する。
 * （リセットより優先して呼ばれる前提）
 */
export async function executeEventFinalization(
  event: EventConfig,
  now: Date,
  budget: number = resolveDeleteBudget(),
): Promise<EventResetResult> {
  const report = await buildAndPersistFinalReport(event, now);
  await ensureReportBackup(report, event.backupRetentionDays, now);
  await trySendFinalReportEmail(report);

  // 出店者課金オプション: 削除の前に、そのイベントの有効な月額
  // サブスクリプションを主催者の Stripe で自動解約する（イベントの
  // 記録が消えた後も請求だけが残り続ける事故を防ぐ）。対象はこの
  // イベントの分だけ。ベストエフォート: 失敗しても終了処理自体は
  // 止めず、失敗件数を結果に残す。
  let billingAutoCancel: EventResetResult['billingAutoCancel'];
  try {
    const organizer = await findOrganizerByOwnerUid(event.ownerUid);
    if (organizer?.billingOptionEnabled) {
      const cancelResult = await cancelEventSubscriptionsForFinalization(
        db,
        organizer.contractId,
        event.id,
      );
      billingAutoCancel = {
        canceledCount: cancelResult.canceledCount,
        failedCount: cancelResult.failedCount,
      };
      if (cancelResult.errors.length > 0) {
        console.error(
          '[EVENT] 終了時の出店者課金の自動解約で失敗:',
          event.id,
          cancelResult.errors,
        );
      }
    }
  } catch (error) {
    console.error('[EVENT] 終了時の出店者課金の自動解約に失敗:', event.id, error);
  }

  // 共通ポータル（本家）の参加先タイルも、このイベント分を消す。
  // members が消去で無くなる前に本人キーを集めて送る（ベストエフォート:
  // 失敗しても終了処理自体は止めない。シークレット未設定の間は無動作）。
  // 削除予算の範囲で送り、残りは次の tick の終了処理で続きを送る。
  try {
    await removeEventFromUnifiedPortal(event.id, { limit: budget });
  } catch (error) {
    console.error('[EVENT] 共通ポータルからの参加先削除に失敗:', event.id, error);
  }

  const result = await executeClear(event, 'finalize', budget);
  if (result.completed) {
    await updateEvent(event.id, {
      status: 'ended',
      finalizedAt: now.toISOString(),
    });
  }
  return billingAutoCancel ? { ...result, billingAutoCancel } : result;
}
