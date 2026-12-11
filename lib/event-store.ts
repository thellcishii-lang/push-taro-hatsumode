// lib/event-store.ts
// イベント設定の Firestore 読み書き層（Admin SDK）。
// データ配置: events/{eventId} にイベント設定を持ち、
// 購読者・クーポン等は events/{eventId} 配下のサブコレクションに置く
// （イベント単位で名前空間を分け、障害や削除が他イベントに波及しないようにする）。
import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { db } from './firebase-admin';
import { DEFAULT_LOCALE, isLocale, normalizeLocale } from './i18n';
import {
  CreateEventInput,
  DEFAULT_BACKUP_RETENTION_DAYS,
  DEFAULT_RESET_MODE,
  DEFAULT_RESET_TIME,
  DEFAULT_SUBSCRIBER_CAP,
  EventConfig,
  MAX_COUPONS_PER_EVENT,
  isValidResetTime,
  EVENT_SUBCOLLECTIONS,
  DEFAULT_AD_SLOTS,
  isValidAdsSlots,
  normalizeAdsApplicationEnabled,
  normalizeAdsEnabled,
  normalizeAdsPrice,
  normalizeAdsSlots,
  normalizeAppIconUrl,
  normalizeBandDisplayName,
  normalizeCouponSettings,
  normalizeEventLinks,
  normalizeGachaPrizes,
  parseAdsApplicationEnabled,
  parseAdsEnabled,
  parseAdsPrice,
  parseAdsSlots,
  parseAppIconUrl,
  parseBandDisplayName,
  parseCouponSettings,
  parseEventLinks,
  parseGachaPrizes,
  receivesCapsPropagation,
  seasonEndDateFor,
} from './event';
import {
  emptySiteSettings,
  normalizeSiteEnabled,
  normalizeSiteSettings,
  parseSiteEnabled,
  parseSiteSettings,
} from './event-site';

const EVENTS_COLLECTION = 'events';

type EventDocData = Omit<EventConfig, 'id' | 'createdAt' | 'updatedAt'> & {
  createdAt?: FirebaseFirestore.Timestamp;
  updatedAt?: FirebaseFirestore.Timestamp;
};

function toEventConfig(id: string, data: FirebaseFirestore.DocumentData): EventConfig {
  return {
    id,
    name: data.name,
    ownerUid: data.ownerUid,
    startDate: data.startDate,
    endDate: data.endDate,
    // 終了日「未定」は導入前のイベントには項目自体が無いため false に倒す
    endDateUndecided: data.endDateUndecided === true,
    resetMode: data.resetMode,
    resetTime: data.resetTime,
    subscriberCap: data.subscriberCap,
    defaultLocale: normalizeLocale(data.defaultLocale),
    // 入場用QRは既定オフ。導入前に作られたイベントには項目自体が無い
    admissionQrEnabled: data.admissionQrEnabled === true,
    // おみくじは既定オン（導入前から表示されていた）。明示的に false の
    // ときだけオフとして読む
    omikujiEnabled: data.omikujiEnabled !== false,
    // 年始プッシュは既定オン（おみくじと同じ扱い）
    newYearPushEnabled: data.newYearPushEnabled !== false,
    newYearPushSentYear:
      typeof data.newYearPushSentYear === 'number'
        ? data.newYearPushSentYear
        : undefined,
    // ガチャは既定オフ。導入前に作られたイベントには項目自体が無い
    gachaEnabled: data.gachaEnabled === true,
    gachaPrizes: parseGachaPrizes(data.gachaPrizes),
    // 主催者リンクは導入前のイベントには項目自体が無い
    links: parseEventLinks(data.links),
    // 広告は既定オフ。導入前に作られたイベントには項目自体が無い
    adsEnabled: parseAdsEnabled(data.adsEnabled),
    adsSlots: parseAdsSlots(data.adsSlots),
    adsPrice: parseAdsPrice(data.adsPrice),
    adsApplicationEnabled: parseAdsApplicationEnabled(data.adsApplicationEnabled),
    // ホーム画面アイコンは未設定が既定。導入前のイベントには項目自体が無い
    appIconUrl: parseAppIconUrl(data.appIconUrl),
    // 表示名は未設定が既定。導入前のイベントには項目自体が無い
    bandDisplayName: parseBandDisplayName(data.bandDisplayName),
    // 特設サイトは既定オフ。導入前に作られたイベントには項目自体が無い
    siteEnabled: parseSiteEnabled(data.siteEnabled),
    siteSettings: parseSiteSettings(data.siteSettings),
    couponCap: data.couponCap ?? MAX_COUPONS_PER_EVENT,
    // クーポン設定は導入前のイベントには項目自体が無い（既定に倒す）
    couponSettings: parseCouponSettings(data.couponSettings),
    backupRetentionDays: data.backupRetentionDays ?? DEFAULT_BACKUP_RETENTION_DAYS,
    status: data.status,
    lastResetDate: data.lastResetDate ?? null,
    manualEndAt: data.manualEndAt ?? null,
    finalizedAt: data.finalizedAt ?? null,
    createdAt: data.createdAt?.toDate?.().toISOString() ?? '',
    updatedAt: data.updatedAt?.toDate?.().toISOString() ?? '',
  };
}

export async function createEvent(input: CreateEventInput): Promise<EventConfig> {
  // 終了日「未定」のときは、保存する終了日をシーズン終了日（1月31日）に
  // 置き換え、開始日との前後検証は行わない（シーズン終了日は常に開始日以降）。
  const endDateUndecided = input.endDateUndecided === true;
  const endDate = endDateUndecided
    ? seasonEndDateFor(input.startDate)
    : input.endDate;
  if (!endDateUndecided && endDate < input.startDate) {
    throw new Error('終了日は開始日以降を指定してください');
  }
  // 終了日はシーズン終了日（1月31日）まで。初詣の契約期間を超えた
  // 終了日は選べない（UI の max 属性と同じ制限をサーバー側でも担保する）。
  if (!endDateUndecided && endDate > seasonEndDateFor(input.startDate)) {
    throw new Error('終了日は1月31日までを指定してください');
  }
  const resetTime = input.resetTime ?? DEFAULT_RESET_TIME;
  if (!isValidResetTime(resetTime)) {
    throw new Error('リセット時刻の形式が不正です（HH:MM）');
  }
  if (input.defaultLocale !== undefined && !isLocale(input.defaultLocale)) {
    throw new Error('対応していない言語です（ja / en / zh / ko）');
  }
  if (
    input.omikujiEnabled !== undefined &&
    typeof input.omikujiEnabled !== 'boolean'
  ) {
    throw new Error('おみくじ設定の形式が不正です');
  }
  if (
    input.newYearPushEnabled !== undefined &&
    typeof input.newYearPushEnabled !== 'boolean'
  ) {
    throw new Error('年始プッシュ設定の形式が不正です');
  }
  if (
    input.gachaEnabled !== undefined &&
    typeof input.gachaEnabled !== 'boolean'
  ) {
    throw new Error('ガチャ設定の形式が不正です');
  }
  // ガチャ等位設定は検証してから正規化した形で保存する
  const gachaPrizes = normalizeGachaPrizes(input.gachaPrizes);
  // 広告設定は検証してから正規化した形で保存する
  const adsEnabled = normalizeAdsEnabled(input.adsEnabled);
  const adsSlots = normalizeAdsSlots(input.adsSlots);
  const adsPrice = normalizeAdsPrice(input.adsPrice);
  const adsApplicationEnabled = normalizeAdsApplicationEnabled(
    input.adsApplicationEnabled,
  );
  // ホーム画面アイコンは検証してから正規化した形で保存する
  const appIconUrl = normalizeAppIconUrl(input.appIconUrl);
  // 表示名は検証してから正規化した形で保存する
  const bandDisplayName = normalizeBandDisplayName(input.bandDisplayName);
  // 特設サイト設定は検証してから正規化した形で保存する
  const siteEnabled = normalizeSiteEnabled(input.siteEnabled);
  const siteSettings =
    input.siteSettings !== undefined
      ? normalizeSiteSettings(input.siteSettings)
      : emptySiteSettings();
  // クーポン設定は検証してから正規化した形で保存する
  const couponSettings = normalizeCouponSettings(input.couponSettings);

  const ref = db.collection(EVENTS_COLLECTION).doc();
  const data: EventDocData = {
    name: input.name,
    ownerUid: input.ownerUid,
    startDate: input.startDate,
    endDate,
    endDateUndecided,
    resetMode: input.resetMode ?? DEFAULT_RESET_MODE,
    resetTime,
    subscriberCap: input.subscriberCap ?? DEFAULT_SUBSCRIBER_CAP,
    defaultLocale: input.defaultLocale ?? DEFAULT_LOCALE,
    admissionQrEnabled: input.admissionQrEnabled ?? false,
    omikujiEnabled: input.omikujiEnabled ?? true,
    newYearPushEnabled: input.newYearPushEnabled ?? true,
    gachaEnabled: input.gachaEnabled ?? false,
    gachaPrizes,
    links: normalizeEventLinks(input.links),
    adsEnabled,
    adsSlots,
    adsPrice,
    adsApplicationEnabled,
    appIconUrl,
    bandDisplayName,
    siteEnabled,
    siteSettings,
    couponCap: input.couponCap ?? MAX_COUPONS_PER_EVENT,
    couponSettings,
    backupRetentionDays:
      input.backupRetentionDays ?? DEFAULT_BACKUP_RETENTION_DAYS,
    status: input.status ?? 'draft',
    lastResetDate: null,
    manualEndAt: null,
    finalizedAt: null,
  };
  await ref.set({
    ...data,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const created = await getEvent(ref.id);
  if (!created) throw new Error('イベントの作成に失敗しました');
  return created;
}

export async function getEvent(eventId: string): Promise<EventConfig | null> {
  const snap = await db.collection(EVENTS_COLLECTION).doc(eventId).get();
  if (!snap.exists) return null;
  return toEventConfig(snap.id, snap.data()!);
}

export async function listEventsByOwner(ownerUid: string): Promise<EventConfig[]> {
  const snap = await db
    .collection(EVENTS_COLLECTION)
    .where('ownerUid', '==', ownerUid)
    .get();
  return snap.docs
    .map((doc) => toEventConfig(doc.id, doc.data()))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export interface EventWithSubscriberCount extends EventConfig {
  subscriberCount: number;
}

/** イベントの現在の購読者数（集計クエリなので大きなコレクションでも軽い）。 */
export async function countEventSubscribers(eventId: string): Promise<number> {
  const snap = await db
    .collection(EVENTS_COLLECTION)
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .count()
    .get();
  return snap.data().count;
}

/**
 * 主催者のイベント一覧に現在の購読者数を付ける（一覧カード表示用）。
 * 終了済み（status === 'ended'）のイベントは一覧に出さない
 * （利用箇所は主催者一覧の GET /api/events のみ。同時作成枠の判定は
 * listEventsByOwner 側で従来どおり全件を対象にする）。
 * 数えられないイベントがあっても一覧自体は出す（そのイベントは 0 として扱う）。
 */
export async function listEventsByOwnerWithSubscriberCounts(
  ownerUid: string,
): Promise<EventWithSubscriberCount[]> {
  const events = (await listEventsByOwner(ownerUid)).filter(
    (event) => event.status !== 'ended',
  );
  return Promise.all(
    events.map(async (event) => ({
      ...event,
      subscriberCount: await countEventSubscribers(event.id).catch(() => 0),
    })),
  );
}

/** スケジューラが「開催中イベント」を拾うための一覧。件数は最大でも数十件想定。 */
export async function listLiveEvents(): Promise<EventConfig[]> {
  const snap = await db
    .collection(EVENTS_COLLECTION)
    .where('status', '==', 'live')
    .get();
  return snap.docs.map((doc) => toEventConfig(doc.id, doc.data()));
}

/** 終了処理の候補（未 finalized の全イベント）。due 判定は isFinalizationDue で行う。 */
export async function listUnfinalizedEvents(): Promise<EventConfig[]> {
  const snap = await db
    .collection(EVENTS_COLLECTION)
    .where('finalizedAt', '==', null)
    .get();
  return snap.docs.map((doc) => toEventConfig(doc.id, doc.data()));
}

/** Firestore のバッチ上限（500）に対する安全側のチャンクサイズ。event-reset.ts と同じ値。 */
const UPDATE_CHUNK_SIZE = 450;

export interface CapsPropagationResult {
  /** 枠を反映できたイベントID */
  updatedEventIds: string[];
  /** 反映に失敗したイベントと理由（1件の失敗で全体は止めない） */
  failed: { eventId: string; error: string }[];
}

/**
 * 契約枠の変更を、その主催者の「終わっていない」イベント
 * （下書き・開催中。receivesCapsPropagation 参照）へ伝播する。
 *
 * 冪等: 同じ枠の再送でも結果は同じ（絶対値で上書きする）。
 * 失敗の局所化: チャンク（450件）単位のバッチで書き、チャンクが
 * 失敗したら1件ずつに落として失敗したイベントだけを結果に集める。
 * 呼び出し側は failed を見て記録すればよく、この関数自体は
 * 個別イベントの失敗では throw しない。
 */
export async function propagateCapsToOwnerEvents(
  ownerUid: string,
  caps: { subscriberCap?: number; couponCap?: number },
): Promise<CapsPropagationResult> {
  const patch: { subscriberCap?: number; couponCap?: number } = {};
  if (caps.subscriberCap !== undefined) patch.subscriberCap = caps.subscriberCap;
  if (caps.couponCap !== undefined) patch.couponCap = caps.couponCap;

  const result: CapsPropagationResult = { updatedEventIds: [], failed: [] };
  if (Object.keys(patch).length === 0) return result;

  const events = await listEventsByOwner(ownerUid);
  const targets = events.filter(receivesCapsPropagation);

  for (let i = 0; i < targets.length; i += UPDATE_CHUNK_SIZE) {
    const chunk = targets.slice(i, i + UPDATE_CHUNK_SIZE);
    try {
      const batch = db.batch();
      for (const event of chunk) {
        batch.update(db.collection(EVENTS_COLLECTION).doc(event.id), {
          ...patch,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
      result.updatedEventIds.push(...chunk.map((event) => event.id));
    } catch {
      // チャンク単位で失敗したら1件ずつに落として、失敗を局所化する。
      for (const event of chunk) {
        try {
          await updateEvent(event.id, patch);
          result.updatedEventIds.push(event.id);
        } catch (error) {
          result.failed.push({
            eventId: event.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  }
  return result;
}

export type UpdateEventInput = Partial<
  Pick<
    EventConfig,
    | 'name'
    | 'startDate'
    | 'endDate'
    | 'endDateUndecided'
    | 'resetMode'
    | 'resetTime'
    | 'subscriberCap'
    | 'defaultLocale'
    | 'admissionQrEnabled'
    | 'omikujiEnabled'
    | 'newYearPushEnabled'
    | 'newYearPushSentYear'
    | 'gachaEnabled'
    | 'gachaPrizes'
    | 'links'
    | 'adsEnabled'
    | 'adsSlots'
    | 'adsPrice'
    | 'adsApplicationEnabled'
    | 'appIconUrl'
    | 'bandDisplayName'
    | 'siteEnabled'
    | 'siteSettings'
    | 'couponCap'
    | 'couponSettings'
    | 'backupRetentionDays'
    | 'status'
    | 'lastResetDate'
    | 'manualEndAt'
    | 'finalizedAt'
  >
>;

export async function updateEvent(
  eventId: string,
  patch: UpdateEventInput,
): Promise<void> {
  if (patch.resetTime !== undefined && !isValidResetTime(patch.resetTime)) {
    throw new Error('リセット時刻の形式が不正です（HH:MM）');
  }
  if (patch.defaultLocale !== undefined && !isLocale(patch.defaultLocale)) {
    throw new Error('対応していない言語です（ja / en / zh / ko）');
  }
  if (
    patch.admissionQrEnabled !== undefined &&
    typeof patch.admissionQrEnabled !== 'boolean'
  ) {
    throw new Error('入場用QR設定の形式が不正です');
  }
  if (
    patch.omikujiEnabled !== undefined &&
    typeof patch.omikujiEnabled !== 'boolean'
  ) {
    throw new Error('おみくじ設定の形式が不正です');
  }
  if (
    patch.newYearPushEnabled !== undefined &&
    typeof patch.newYearPushEnabled !== 'boolean'
  ) {
    throw new Error('年始プッシュ設定の形式が不正です');
  }
  if (
    patch.gachaEnabled !== undefined &&
    typeof patch.gachaEnabled !== 'boolean'
  ) {
    throw new Error('ガチャ設定の形式が不正です');
  }
  // ガチャ等位設定は検証してから正規化した形で保存する
  const gachaPrizes =
    patch.gachaPrizes !== undefined
      ? normalizeGachaPrizes(patch.gachaPrizes)
      : undefined;
  if (
    patch.endDateUndecided !== undefined &&
    typeof patch.endDateUndecided !== 'boolean'
  ) {
    throw new Error('終了日未定フラグの形式が不正です');
  }
  if (
    patch.manualEndAt !== undefined &&
    patch.manualEndAt !== null &&
    typeof patch.manualEndAt !== 'string'
  ) {
    throw new Error('手動終了日時の形式が不正です');
  }
  // 主催者リンクは検証してから正規化した形で保存する
  const links =
    patch.links !== undefined ? normalizeEventLinks(patch.links) : undefined;
  // 広告設定は検証してから正規化した形で保存する
  if (patch.adsSlots !== undefined && !isValidAdsSlots(patch.adsSlots)) {
    throw new Error('広告の枠数が不正です');
  }
  const adsEnabled =
    patch.adsEnabled !== undefined
      ? normalizeAdsEnabled(patch.adsEnabled)
      : undefined;
  const adsSlots =
    patch.adsSlots !== undefined
      ? normalizeAdsSlots(patch.adsSlots)
      : undefined;
  const adsPrice =
    patch.adsPrice !== undefined ? normalizeAdsPrice(patch.adsPrice) : undefined;
  const adsApplicationEnabled =
    patch.adsApplicationEnabled !== undefined
      ? normalizeAdsApplicationEnabled(patch.adsApplicationEnabled)
      : undefined;
  // ホーム画面アイコンは検証してから正規化した形で保存する
  const appIconUrl =
    patch.appIconUrl !== undefined
      ? normalizeAppIconUrl(patch.appIconUrl)
      : undefined;
  // 表示名は検証してから正規化した形で保存する
  const bandDisplayName =
    patch.bandDisplayName !== undefined
      ? normalizeBandDisplayName(patch.bandDisplayName)
      : undefined;
  // 特設サイト設定は検証してから正規化した形で保存する
  const siteEnabled =
    patch.siteEnabled !== undefined
      ? normalizeSiteEnabled(patch.siteEnabled)
      : undefined;
  const siteSettings =
    patch.siteSettings !== undefined
      ? normalizeSiteSettings(patch.siteSettings)
      : undefined;
  // クーポン設定は検証してから正規化した形で保存する
  const couponSettings =
    patch.couponSettings !== undefined
      ? normalizeCouponSettings(patch.couponSettings)
      : undefined;
  if (
    patch.startDate !== undefined &&
    patch.endDate !== undefined &&
    patch.endDateUndecided !== true &&
    patch.endDate < patch.startDate
  ) {
    throw new Error('終了日は開始日以降を指定してください');
  }
  // 終了日はシーズン終了日（1月31日）まで（作成時と同じ制限）。
  // 開始日がパッチに無い場合は保存済みの開始日を基準にする。
  // 「未定」への変更時は呼び出し側（PATCH ルート）が終了日をシーズン
  // 終了日に寄せており、ここでは対象外にする。
  if (patch.endDate !== undefined && patch.endDateUndecided !== true) {
    const startDate =
      patch.startDate ?? (await getEvent(eventId))?.startDate;
    if (startDate && patch.endDate > seasonEndDateFor(startDate)) {
      throw new Error('終了日は1月31日までを指定してください');
    }
  }
  await db
    .collection(EVENTS_COLLECTION)
    .doc(eventId)
    .update({
      ...patch,
      ...(links !== undefined ? { links } : {}),
      ...(gachaPrizes !== undefined ? { gachaPrizes } : {}),
      ...(adsEnabled !== undefined ? { adsEnabled } : {}),
      ...(adsSlots !== undefined ? { adsSlots } : {}),
      ...(adsPrice !== undefined ? { adsPrice } : {}),
      ...(adsApplicationEnabled !== undefined ? { adsApplicationEnabled } : {}),
      ...(appIconUrl !== undefined ? { appIconUrl } : {}),
      ...(bandDisplayName !== undefined ? { bandDisplayName } : {}),
      ...(siteEnabled !== undefined ? { siteEnabled } : {}),
      ...(siteSettings !== undefined ? { siteSettings } : {}),
      ...(couponSettings !== undefined ? { couponSettings } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
}

/** Firestore のバッチ上限（500）に対する安全側のチャンクサイズ。event-reset.ts と同じ値。 */
const DELETE_CHUNK_SIZE = 450;

/** コレクションを先頭からチャンク削除し、空になるまで繰り返す。 */
async function drainCollectionCompletely(
  collectionRef: FirebaseFirestore.CollectionReference,
): Promise<void> {
  for (;;) {
    const snap = await collectionRef.limit(DELETE_CHUNK_SIZE).get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    if (snap.size < DELETE_CHUNK_SIZE) return;
  }
}

/**
 * イベントを完全に削除する（主催者の削除操作用）。
 *
 * 対象は events/{eventId} 本体と、その配下の全サブコレクション
 * （subscribers / members / claims / redemptions / exhibitors / coupons /
 * campaigns / dailyStats / infoPdfs など、実在するものを listCollections で拾う）、
 * および Storage 上の実ファイル（現行形式 organizers/{ownerUid}/events/{eventId}/
 * 配下と、移行前の旧形式 events/{eventId}/ 配下の両方）。
 * 最終レポート（event_reports）と運営用バックアップ（event_report_backups）は
 * 別コレクションにあり、ここでは一切触らない。
 *
 * 終了処理（finalization）と違い、こちらはイベントドキュメント自体も消す。
 * 想定する対象は下書きと終了済みで、終了済みは終了処理で主要サブコレクションが
 * 既に消えており、下書きは参拝者データを持たないため、一括で消し切れる。
 * 途中で失敗しても、本体を最後に消すため再実行で残りを消せる（冪等）。
 * 削除可否（状態チェック）は呼び出し側で行うこと。
 */
export async function deleteEventCompletely(eventId: string): Promise<void> {
  const ref = db.collection(EVENTS_COLLECTION).doc(eventId);
  // 1. Storage の実ファイル（案内 PDF・宣伝ファイル等）。
  //    保存済みパスは現行形式（organizers/{uid}/events/{eventId}/）と
  //    移行前の旧形式（events/{eventId}/）が混在しうるので両方を消す。
  const bucket = getStorage().bucket();
  await bucket.deleteFiles({ prefix: `events/${eventId}/` });
  const snap = await ref.get();
  const ownerUid = snap.exists ? String(snap.data()?.ownerUid ?? '') : '';
  if (ownerUid) {
    await bucket.deleteFiles({
      prefix: `organizers/${ownerUid}/events/${eventId}/`,
    });
  }
  // 2. サブコレクションをすべてチャンク削除する。
  const collections = await ref.listCollections();
  for (const collection of collections) {
    await drainCollectionCompletely(collection);
  }
  // 3. イベント本体。
  await ref.delete();
}
