// lib/event-ai-edit.ts
// Push-taro 初詣 の「AI編集」基盤（events/{eventId} 配下）。
//
// 仕様（~/workspace/goals/push-taro-hatsumode-new-year-variant/files/
// ai-edit-spec-draft.md、2026-12-01 石井さん承認）:
// - 主催者は管理画面で「AI編集キー」を発行し、自分の AI にキーと
//   接続ガイドの URL を渡す。AI は HTTPS API（/api/ai/v1/...）に
//   ヘッダ X-AI-Key で接続し、管理画面の代わりに編集する。
// - キーの保存はハッシュのみ。方式は SNS 投稿キューキー
//   （lib/event-social.ts）と同一の scrypt 形式で、ハッシュ化・照合は
//   そちらの純粋関数をそのまま使う。
// - AI が行った変更はすべて aiEditLogs に記録し、管理画面で見られる。
// - イベントIDは主催者が知らなくてよい（2026-12-05 追加）: AI はキー
//   だけで GET /api/ai/v1/events を叩き、キーの検索用ハッシュ
//   （keyLookupHash）から所属イベントを特定してから編集に入る。
// - キー単位のレート制限（1分60回・1日2,000回。叩き台の提案値）を超えたら
//   429。カウンタはキーのドキュメントに持つ（実用的な簡易実装）。
// - aiEditKeys / aiEditLogs はリセット・終了削除の対象外
//   （電話番号を含まない台帳。SNS キューキーと同じ扱い）。
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  hashQueueKey,
  verifyQueueKeyHash,
} from './event-social';
import type { SiteSettings } from './event-site';
import { createAiConnectToken } from './ai-connect-token';

export const EVENT_AI_EDIT_KEYS_COLLECTION = 'aiEditKeys';
export const EVENT_AI_EDIT_LOGS_COLLECTION = 'aiEditLogs';

/** レート制限（キー単位）。叩き台の提案値。 */
export const AI_EDIT_RATE_LIMIT_PER_MINUTE = 60;
export const AI_EDIT_RATE_LIMIT_PER_DAY = 2000;

/** 編集履歴の表示上限（管理画面・新しい順）。 */
export const AI_EDIT_LOG_LIST_LIMIT = 50;

/** キーのラベルの最大文字数。 */
export const AI_EDIT_KEY_LABEL_MAX_LENGTH = 50;

// ─── 型 ───

export interface AiEditKeySummary {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

export interface AiEditKeyMaterial {
  keyId: string;
  key: string;
  /** 連携URL（本文は最初に開いてから30分表示、発行から24時間以内に開く）トークン（発行直後に一度だけ出す）。 */
  connectToken: string;
  /** 連携URLの期限（ISO文字列）。 */
  connectExpiresAt: string;
}

/** キー素材（IDと平文だけ）。連携トークンは発行時に付け足す。 */
export interface AiEditKeySeed {
  keyId: string;
  key: string;
}

export interface AiEditLogEntry {
  id: string;
  keyId: string;
  keyLabel: string;
  action: string;
  target: string;
  summary: string;
  at: string | null;
}

// ─── 純粋関数: キー素材・ラベル検証 ───

/** 新しい AI編集キーの素材を生成する（純粋関数）。平文は一度だけ返す。 */
export function generateAiEditKeyMaterial(): AiEditKeySeed {
  return {
    keyId: `aikey_${randomBytes(9).toString('hex')}`,
    key: randomBytes(32).toString('base64url'),
  };
}

/**
 * キーの「検索用ハッシュ」（純粋関数）。キーだけから所属イベントを
 * 特定する発見エンドポイント（GET /api/ai/v1/events）の検索キー。
 * キー本体は 256bit のランダム値なので、無塩の SHA-256 でも総当たりは
 * 現実的でなく、検索用に使える。本照合は従来どおり scrypt
 * （keyHash）が担い、これはあくまで候補を1件に絞るための索引。
 */
export function aiEditKeyLookupHash(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export type ParseAiEditKeyLabelResult =
  | { ok: true; label: string }
  | { ok: false; error: string };

/**
 * キー発行時のラベル検証（純粋関数）。
 * ラベルは主催者のメモ（例「自宅のClaude」）。未指定は「AI」に倒す。
 */
export function parseAiEditKeyLabel(raw: unknown): ParseAiEditKeyLabelResult {
  if (raw === undefined || raw === null) return { ok: true, label: 'AI' };
  if (typeof raw !== 'string') {
    return { ok: false, error: 'ラベルの形式が不正です' };
  }
  const label = raw.trim();
  if (!label) return { ok: true, label: 'AI' };
  if (label.length > AI_EDIT_KEY_LABEL_MAX_LENGTH) {
    return {
      ok: false,
      error: `ラベルは${AI_EDIT_KEY_LABEL_MAX_LENGTH}文字以内で入力してください`,
    };
  }
  return { ok: true, label };
}

// ─── 純粋関数: レート制限 ───

export interface AiEditQuotaState {
  /** 分ウィンドウのキー（epoch 分）。 */
  minuteKey: number;
  minuteCount: number;
  /** 日ウィンドウのキー（JST の 'YYYY-MM-DD'）。 */
  dayKey: string;
  dayCount: number;
}

export function emptyAiEditQuotaState(now: Date): AiEditQuotaState {
  return {
    minuteKey: Math.floor(now.getTime() / 60000),
    minuteCount: 0,
    dayKey: jstDayKey(now),
    dayCount: 0,
  };
}

/** JST の日付キー（'YYYY-MM-DD'）。UTC+9 にずらして ISO 文字列から取る。 */
export function jstDayKey(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export type AiEditQuotaResult =
  | { allowed: true; state: AiEditQuotaState }
  | { allowed: false; state: AiEditQuotaState; retryAfterSeconds: number };

/**
 * レート制限の判定（純粋関数）。
 * ウィンドウが変わっていれば数え直し、範囲内なら 1 回分を消費した
 * 状態を返す。超えた場合は消費せず、再試行までの目安秒数を返す。
 */
export function evaluateAiEditQuota(
  state: AiEditQuotaState,
  now: Date,
): AiEditQuotaResult {
  const minuteKey = Math.floor(now.getTime() / 60000);
  const dayKey = jstDayKey(now);
  const current: AiEditQuotaState = {
    minuteKey,
    minuteCount: state.minuteKey === minuteKey ? state.minuteCount : 0,
    dayKey,
    dayCount: state.dayKey === dayKey ? state.dayCount : 0,
  };
  if (current.minuteCount >= AI_EDIT_RATE_LIMIT_PER_MINUTE) {
    const msIntoMinute = now.getTime() % 60000;
    return {
      allowed: false,
      state: current,
      retryAfterSeconds: Math.max(1, Math.ceil((60000 - msIntoMinute) / 1000)),
    };
  }
  if (current.dayCount >= AI_EDIT_RATE_LIMIT_PER_DAY) {
    return { allowed: false, state: current, retryAfterSeconds: 3600 };
  }
  return {
    allowed: true,
    state: {
      ...current,
      minuteCount: current.minuteCount + 1,
      dayCount: current.dayCount + 1,
    },
  };
}

/** Firestore に保存された値からレート制限の状態を読み解く（寛容）。 */
export function readAiEditQuotaState(
  data: FirebaseFirestore.DocumentData | undefined,
): AiEditQuotaState {
  return {
    minuteKey:
      typeof data?.quotaMinuteKey === 'number' ? data.quotaMinuteKey : 0,
    minuteCount:
      typeof data?.quotaMinuteCount === 'number' ? data.quotaMinuteCount : 0,
    dayKey: typeof data?.quotaDayKey === 'string' ? data.quotaDayKey : '',
    dayCount: typeof data?.quotaDayCount === 'number' ? data.quotaDayCount : 0,
  };
}

// ─── 純粋関数: サイト設定の変更要約 ───

/**
 * サイト設定の保存前後の差分を、日本語の短い要約行にする（純粋関数）。
 * AI が主催者へ報告するための文面と、編集履歴の要約に使う。
 */
export function summarizeSiteSettingsDiff(
  before: { siteEnabled: boolean; siteSettings: SiteSettings },
  after: { siteEnabled: boolean; siteSettings: SiteSettings },
): string[] {
  const lines: string[] = [];
  const b = before.siteSettings;
  const a = after.siteSettings;
  const same = (x: unknown, y: unknown) =>
    JSON.stringify(x) === JSON.stringify(y);
  if (before.siteEnabled !== after.siteEnabled) {
    lines.push(
      after.siteEnabled
        ? '特設サイトを有効にしました'
        : '特設サイトを無効にしました',
    );
  }
  if (b.themeColor !== a.themeColor) {
    lines.push(
      a.themeColor
        ? `テーマカラーを ${a.themeColor} に変更しました`
        : 'テーマカラーを未設定（既定の赤）に戻しました',
    );
  }
  if (!same(b.colors, a.colors)) {
    lines.push('サイトの色を変更しました');
  }
  if (!same(b.colorRequest, a.colorRequest)) {
    lines.push(
      a.colorRequest
        ? `色リクエストを ${a.colorRequest.hex} に更新しました`
        : '色リクエストを取り消しました',
    );
  }
  if (!same(b.topVisual, a.topVisual)) {
    lines.push(
      a.topVisual.mode === 'scrub'
        ? `トップ画像をスクラブ（${a.topVisual.images.length}枚）に変更しました`
        : `トップ画像を変更しました（${a.topVisual.images.length}枚）`,
    );
  }
  if (!same(b.topBlocks, a.topBlocks)) {
    lines.push(`トップの説明ブロックを ${a.topBlocks.length} 件に変更しました`);
  }
  if (b.mapAddress !== a.mapAddress || b.mapNote !== a.mapNote) {
    lines.push('地図・アクセスの表示を変更しました');
  }
  if (
    b.organizerName !== a.organizerName ||
    b.organizerProfile !== a.organizerProfile ||
    b.organizerContact !== a.organizerContact
  ) {
    lines.push('主催者ページの表示を変更しました');
  }
  if (!same(b.notices, a.notices)) {
    lines.push(`お知らせを ${a.notices.length} 件に変更しました`);
  }
  if (!same(b.timetable, a.timetable)) {
    lines.push(`タイムテーブルを ${a.timetable.length} 件に変更しました`);
  }
  if (!same(b.theme, a.theme)) {
    lines.push(
      a.theme.enabled
        ? `お題を「${a.theme.title}」に変更しました`
        : 'お題を無効にしました',
    );
  }
  if (b.snsPostEnabled !== a.snsPostEnabled) {
    lines.push(
      a.snsPostEnabled
        ? 'SNS AI連携を有効にしました'
        : 'SNS AI連携を無効にしました',
    );
  }
  if (!same(b.snsFilters, a.snsFilters)) {
    lines.push(`SNS確認フィルターを ${a.snsFilters.length} 件に変更しました`);
  }
  if (!same(b.seo, a.seo)) {
    const fields = (
      [
        ['タイトル', a.seo.title],
        ['ディスクリプション', a.seo.description],
        ['キーワード', a.seo.keywords],
      ] as const
    )
      .map(([label, value]) => `${label}=${value ?? '自動'}`)
      .join('・');
    lines.push(`SEO設定を変更しました（${fields}）`);
  }
  return lines;
}

// ─── Firestore 読み書き ───

function keysRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_AI_EDIT_KEYS_COLLECTION);
}

function logsRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_AI_EDIT_LOGS_COLLECTION);
}

function toIsoString(value: unknown): string | null {
  const timestamp = value as { toDate?: () => Date } | undefined;
  return timestamp?.toDate?.().toISOString() ?? null;
}

/**
 * AI編集キーを発行する。画面へ出すのは連携URLトークン
 * （connectToken）だけ（キー平文は連携URL本文の表示猶予内でのみ
 * 見え、発行APIの応答には含めない）。
 * ドキュメントにはキーのハッシュと、
 * トークンのハッシュ・暗号化されたキーだけを保存する。
 */
export async function issueAiEditKey(
  db: Firestore,
  eventId: string,
  label: string,
  now: Date = new Date(),
): Promise<AiEditKeyMaterial> {
  const seed = generateAiEditKeyMaterial();
  const keyHash = await hashQueueKey(seed.key);
  const connect = createAiConnectToken({
    kind: 'organizer',
    eventId,
    keyId: seed.keyId,
    key: seed.key,
    now,
  });
  await keysRef(db, eventId).doc(seed.keyId).set({
    keyHash,
    // キー単体からイベントを引くための検索用ハッシュ（発見用）。
    // これが無い旧キーは発見エンドポイントでは引けない（再発行が必要）。
    keyLookupHash: aiEditKeyLookupHash(seed.key),
    ...connect.fields,
    label,
    createdAt: FieldValue.serverTimestamp(),
    lastUsedAt: null,
    revokedAt: null,
  });
  return {
    ...seed,
    connectToken: connect.token,
    connectExpiresAt: connect.expiresAt,
  };
}

function mapAiEditKeySummary(
  id: string,
  data: FirebaseFirestore.DocumentData,
): AiEditKeySummary {
  const revokedAt = toIsoString(data.revokedAt);
  return {
    id,
    label: typeof data.label === 'string' ? data.label : '',
    createdAt: toIsoString(data.createdAt),
    lastUsedAt: toIsoString(data.lastUsedAt),
    revokedAt,
    revoked: revokedAt !== null,
  };
}

/** 発行済みキーのメタ情報一覧（平文・ハッシュは出さない、新しい順）。 */
export async function listAiEditKeys(
  db: Firestore,
  eventId: string,
): Promise<AiEditKeySummary[]> {
  const snap = await keysRef(db, eventId).get();
  return snap.docs
    .map((doc) => mapAiEditKeySummary(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** キーを失効させる。存在しなければ false。 */
export async function revokeAiEditKey(
  db: Firestore,
  eventId: string,
  keyId: string,
): Promise<boolean> {
  const ref = keysRef(db, eventId).doc(keyId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  if (snap.data()?.revokedAt) return true;
  await ref.update({
    revokedAt: FieldValue.serverTimestamp(),
    // 連携URLが残っていても使えないよう、暗号化キーも消す。
    connectKeyCipher: null,
  });
  return true;
}

/**
 * キーが1件も無い場合のタイミング均一化用ダミー（lib/event-social.ts と
 * 同じ値。実際のキーとは一致しない）。
 */
const DUMMY_AI_EDIT_KEY_HASH =
  'scrypt$16384$8$1$mmV4w7GCRl8JUvzfPkJDYw$jAhcM__gqKRn5yNkGFL4mVlGChUCkzzhadXAPOIzvpE';

export interface VerifiedAiEditKey {
  keyId: string;
  label: string;
}

/**
 * AI側 API のキー認証。イベントの有効な（未失効の）キーのいずれかと
 * 一致すれば、そのキーの情報を返す。一致するキーが1件も無い場合は
 * ダミー照合で時間を均し、「キーが発行されているか」を時間差で
 * 推測させない。
 */
export async function verifyAiEditKey(
  db: Firestore,
  eventId: string,
  presented: string | null | undefined,
): Promise<VerifiedAiEditKey | null> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return null;
  const snap = await keysRef(db, eventId).get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return !data.revokedAt && typeof data.keyHash === 'string' && data.keyHash;
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_AI_EDIT_KEY_HASH);
    return null;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      return {
        keyId: doc.id,
        label: typeof doc.data().label === 'string' ? doc.data().label : '',
      };
    }
  }
  return null;
}

export interface ResolvedAiEditKey {
  eventId: string;
  keyId: string;
  label: string;
}

/**
 * キー単体から所属イベントを特定する（発見エンドポイント用）。
 * 主催者がイベントIDを知らなくてよいよう、AI はキーだけで接続し、
 * まずこの関数で自分のイベントを引く（2026-12-05 石井さんの E2E 決定）。
 * 検索用ハッシュ（keyLookupHash）でコレクショングループ検索して候補を
 * 絞り、本照合は従来どおり scrypt で行う。失効済みは候補から外す。
 * 検索用ハッシュを持たない旧キー（この変更前に発行されたキー）は
 * 引けないため、主催者に再発行してもらう前提。
 */
export async function findAiEditKeyEvent(
  db: Firestore,
  presented: string | null | undefined,
): Promise<ResolvedAiEditKey | null> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return null;
  const snap = await db
    .collectionGroup(EVENT_AI_EDIT_KEYS_COLLECTION)
    .where('keyLookupHash', '==', aiEditKeyLookupHash(key))
    .get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return !data.revokedAt && typeof data.keyHash === 'string' && data.keyHash;
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_AI_EDIT_KEY_HASH);
    return null;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      const eventRef = doc.ref.parent.parent;
      if (!eventRef) continue;
      return {
        eventId: eventRef.id,
        keyId: doc.id,
        label: typeof doc.data().label === 'string' ? doc.data().label : '',
      };
    }
  }
  return null;
}

export type ConsumeAiEditQuotaResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * レート制限の消費（キー単位）。キーのドキュメントにカウンタを持ち、
 * トランザクションで判定と加算を同時に行う。あわせて最終利用時刻も
 * 更新する。制限を超えた場合は消費しない。
 */
export async function consumeAiEditQuota(
  db: Firestore,
  eventId: string,
  keyId: string,
  now: Date = new Date(),
): Promise<ConsumeAiEditQuotaResult> {
  const ref = keysRef(db, eventId).doc(keyId);
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return { allowed: false, retryAfterSeconds: 60 };
    const result = evaluateAiEditQuota(
      readAiEditQuotaState(snap.data()),
      now,
    );
    if (!result.allowed) {
      return { allowed: false, retryAfterSeconds: result.retryAfterSeconds };
    }
    transaction.update(ref, {
      quotaMinuteKey: result.state.minuteKey,
      quotaMinuteCount: result.state.minuteCount,
      quotaDayKey: result.state.dayKey,
      quotaDayCount: result.state.dayCount,
      lastUsedAt: FieldValue.serverTimestamp(),
    });
    return { allowed: true };
  });
}

// ─── 編集履歴 ───

/** AI が行った変更を履歴に1件記録する。 */
export async function recordAiEditLog(
  db: Firestore,
  eventId: string,
  entry: {
    keyId: string;
    keyLabel: string;
    action: string;
    target: string;
    summary: string;
  },
): Promise<void> {
  await logsRef(db, eventId).doc().set({
    keyId: entry.keyId,
    keyLabel: entry.keyLabel,
    action: entry.action,
    target: entry.target,
    summary: entry.summary,
    at: FieldValue.serverTimestamp(),
  });
}

function mapAiEditLog(
  id: string,
  data: FirebaseFirestore.DocumentData,
): AiEditLogEntry {
  return {
    id,
    keyId: typeof data.keyId === 'string' ? data.keyId : '',
    keyLabel: typeof data.keyLabel === 'string' ? data.keyLabel : '',
    action: typeof data.action === 'string' ? data.action : '',
    target: typeof data.target === 'string' ? data.target : '',
    summary: typeof data.summary === 'string' ? data.summary : '',
    at: toIsoString(data.at),
  };
}

/** 編集履歴（新しい順）。管理画面の表示用。 */
export async function listAiEditLogs(
  db: Firestore,
  eventId: string,
  limit: number = AI_EDIT_LOG_LIST_LIMIT,
): Promise<AiEditLogEntry[]> {
  const snap = await logsRef(db, eventId).get();
  return snap.docs
    .map((doc) => mapAiEditLog(doc.id, doc.data()))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
    .slice(0, limit);
}
