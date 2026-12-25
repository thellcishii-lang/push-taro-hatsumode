// lib/event-social.ts
// Push-taro 初詣 の SNS 投稿キュー基盤（events/{eventId} 配下）。
//
// 仕様（町おこし・スタンプラリーの投稿キューと同じ半自動モデル）:
// - 起点は2つ。(1)「お題」への参加者投稿: サイト設定 snsPostEnabled が
//   ON のイベントでは、投稿がそのまま「投稿待ちキュー」（socialPosts、
//   status='queued'）に入る。(2) 主催者の手動作成: 管理画面の投稿作成
//   フォームから本文＋写真で直接キューに入れられる（町おこし型。
//   主催者が作ること自体が意思表示のため snsPostEnabled の対象外）。
// - 実際の SNS 投稿は製品ではなく **主催者自身の Muse** が行う
//   （製品に Graph API は組まない）。主催者の Muse が朝・昼・夜に
//   キュー確認 API を叩き、問題のないものを投稿して、完了 API で
//   「投稿済み」（status='posted'）を付けに来る。
// - 投稿先の振り分け（2026-11-28 決定・製品ライン共通）:
//   すべて Threads に出す。Instagram に出すのは画像付きのものだけ。
//   振り分けは destinationsForPost が決め、キュー確認 API の
//   レスポンスに destinations として含める。
// - 確認フィルター（サイト設定 snsFilters。既定3件・最大10件）も
//   キュー確認 API のレスポンスに含める。主催者の Muse は、
//   フィルターに触れるものを主催者の確認に回す（半自動の振り分け）。
//   主催者は管理画面からキューを「見送り」（status='skipped'）にも
//   できる。見送り・削除はキュー側だけの操作で、お題の投稿自体は
//   残る。
// - Muse 用 API の認証はイベントごとの「連携キー」。管理画面では
//   キー平文ではなく連携URL（/ai-connect/{token}）だけを発行直後に
//   出し、案内は連携URL本文に入れる（2026-12-25 石井さん:
//   「初詣の SNSAI連携のとこも、今はキーしか出ないから、URL型に
//   変えよう」）。socialQueueKeys/{keyId} にはキーのハッシュと、
//   トークンのハッシュ・暗号化されたキーだけを保存する
//   （scrypt 形式はスタンプラリー lib/event-social.ts と同一）。
// - socialPosts / socialQueueKeys はリセット・終了削除の対象外
//   （電話番号を含まない台帳。お題の投稿と同じ扱い）。
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { createAiConnectToken } from './ai-connect-token';

export const EVENT_SOCIAL_POSTS_COLLECTION = 'socialPosts';
export const EVENT_SOCIAL_QUEUE_KEYS_COLLECTION = 'socialQueueKeys';

/** 本文の上限。Threads / Instagram の投稿にそのまま使える長さに合わせる。 */
export const SOCIAL_POST_TEXT_MAX_LENGTH = 2200;
/** 写真の上限枚数。 */
export const SOCIAL_POST_PHOTO_MAX_COUNT = 4;

// ─── 型 ───

export type SocialPostStatus = 'queued' | 'posted' | 'skipped';

export type SocialDestination = 'threads' | 'instagram';

export interface SocialPost {
  id: string;
  text: string;
  photoUrls: string[];
  status: SocialPostStatus;
  /** お題の投稿から入った場合の投稿ID（themePosts のドキュメントID）。手動追加は null。 */
  sourceThemePostId: string | null;
  /** 投稿者の表示名（お題の投稿の名前。無ければ空文字）。 */
  authorName: string;
  createdAt: string | null;
  postedAt: string | null;
  postedUrl: string | null;
}

export interface SocialQueueKeySummary {
  id: string;
  createdAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

// ─── 純粋関数: 投稿先の振り分け ───

/**
 * 投稿先の振り分け（2026-11-28 決定）。
 * すべて Threads。Instagram は画像付きのものだけ。
 */
export function destinationsForPost(
  post: Pick<SocialPost, 'photoUrls'>,
): SocialDestination[] {
  return post.photoUrls.length > 0 ? ['threads', 'instagram'] : ['threads'];
}

// ─── 純粋関数: 投稿入力の検証 ───

export interface ParsedSocialPostInput {
  text: string;
  photoUrls: string[];
}

export type ParseSocialPostResult =
  | { ok: true; value: ParsedSocialPostInput }
  | { ok: false; error: string };

/**
 * 投稿作成の入力検証（純粋関数）。
 * 本文は必須（空白のみは不可）で上限文字数まで。写真は最大4枚、
 * 各URLは https の文字列のみ。
 */
export function parseSocialPostInput(raw: unknown): ParseSocialPostResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'リクエスト形式が不正です' };
  }
  const source = raw as Record<string, unknown>;

  const text = typeof source.text === 'string' ? source.text.trim() : '';
  if (!text) {
    return { ok: false, error: '本文を入力してください' };
  }
  if (text.length > SOCIAL_POST_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      error: `本文は${SOCIAL_POST_TEXT_MAX_LENGTH}文字以内で入力してください`,
    };
  }

  let photoUrls: string[] = [];
  if (source.photoUrls !== undefined) {
    if (!Array.isArray(source.photoUrls)) {
      return { ok: false, error: 'photoUrls の形式が不正です' };
    }
    if (source.photoUrls.length > SOCIAL_POST_PHOTO_MAX_COUNT) {
      return {
        ok: false,
        error: `写真は${SOCIAL_POST_PHOTO_MAX_COUNT}枚までです`,
      };
    }
    for (const url of source.photoUrls) {
      if (typeof url !== 'string' || !url.startsWith('https://')) {
        return { ok: false, error: 'photoUrls の形式が不正です' };
      }
    }
    photoUrls = source.photoUrls as string[];
  }

  return { ok: true, value: { text, photoUrls } };
}

/**
 * 完了報告（postedUrl）の検証（純粋関数）。postedUrl は任意で、
 * 渡す場合は https の URL 文字列のみ受け付ける。
 */
export function parsePostedUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 2048) {
    return { ok: false, error: 'postedUrl の形式が不正です' };
  }
  return { ok: true, value: raw };
}

// ─── 純粋関数: 並び替え ───

/** 新しい順（作成日時。無ければ id で安定させる）。管理画面の一覧用。 */
export function sortSocialPostsNewestFirst(posts: SocialPost[]): SocialPost[] {
  return [...posts].sort((a, b) => {
    const aKey = a.createdAt ?? '';
    const bKey = b.createdAt ?? '';
    return bKey.localeCompare(aKey) || b.id.localeCompare(a.id);
  });
}

/** 古い順。Muse 用キューは先入れ先出しで古いものから投稿させる。 */
export function sortSocialPostsOldestFirst(posts: SocialPost[]): SocialPost[] {
  return [...posts].sort((a, b) => {
    const aKey = a.createdAt ?? '';
    const bKey = b.createdAt ?? '';
    return aKey.localeCompare(bKey) || a.id.localeCompare(b.id);
  });
}

// ─── 連携キー: 生成・ハッシュ化・照合 ───

export interface QueueKeyMaterial {
  keyId: string;
  key: string;
  /** 連携URLのトークン（発行直後に一度だけ画面へ出す）。 */
  connectToken?: string;
  connectExpiresAt?: string;
}

/** 新しい連携キーの素材を生成する（純粋関数）。平文は一度だけ返す。 */
export function generateQueueKeyMaterial(): QueueKeyMaterial {
  return {
    keyId: `qkey_${randomBytes(9).toString('hex')}`,
    key: randomBytes(32).toString('base64url'),
  };
}

function scryptAsync(
  secret: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, keylen, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const SALT_BYTES = 16;

// 保存形式: scrypt$<N>$<r>$<p>$<salt base64url>$<hash base64url>
// 参加店アクセスコード（lib/exhibitor-access.ts）と同一形式・同一パラメータ。
export async function hashQueueKey(key: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = (await scryptAsync(key, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })) as Buffer;
  return [
    'scrypt',
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

/**
 * 照合（タイミング安全な比較）。保存値が無い・壊れている場合は false。
 * 保存値側のパラメータが想定外に大きい場合は DoS 回避のため照合しない。
 */
export async function verifyQueueKeyHash(
  key: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || N <= 1 || N > 2 ** 20 || (N & (N - 1)) !== 0) {
    return false;
  }
  if (!Number.isInteger(r) || r < 1 || r > 16) return false;
  if (!Number.isInteger(p) || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  if (salt.length === 0 || salt.length > 64) return false;
  if (expected.length === 0 || expected.length > 64) return false;
  try {
    const derived = (await scryptAsync(key, salt, expected.length, {
      N,
      r,
      p,
    })) as Buffer;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ─── 純粋関数: 写真検証 ───

/** 投稿写真1枚の上限サイズ。 */
export const SOCIAL_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** 受け付ける写真の Content-Type と拡張子の対応。 */
export const SOCIAL_PHOTO_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export type SocialPhotoValidation =
  | { ok: true; extension: string }
  | { ok: false; error: string };

/**
 * 投稿写真の検証（純粋関数）。jpg/png/webp のみ、1枚5MBまで。
 * 初詣にはレビュー写真のような既存の写真検証が無いため、町おこしの
 * lib/event-review.ts の validateReviewPhoto と同じ形でここに置く。
 * アップロード API が保存前に呼ぶ。
 */
export function validateSocialPhoto(input: {
  contentType: string;
  size: number;
}): SocialPhotoValidation {
  const extension = SOCIAL_PHOTO_EXTENSIONS[input.contentType];
  if (!extension) {
    return {
      ok: false,
      error: '写真は JPEG / PNG / WebP のいずれかでアップロードしてください',
    };
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: '写真ファイルが空です' };
  }
  if (input.size > SOCIAL_PHOTO_MAX_BYTES) {
    return { ok: false, error: '写真は1枚5MBまでです' };
  }
  return { ok: true, extension };
}

/** 投稿写真の保存先パス。 */
export function socialPhotoStoragePath(
  eventId: string,
  fileName: string,
): string {
  return `events/${eventId}/social-photos/${fileName}`;
}

/**
 * キーが1件も無い場合のタイミング均一化用ダミー。照合時間の差で
 * 「キーが発行されているか」を推測されないようにするためのもので、
 * 実際のキーとは一致しない。
 */
const DUMMY_QUEUE_KEY_HASH =
  'scrypt$16384$8$1$mmV4w7GCRl8JUvzfPkJDYw$jAhcM__gqKRn5yNkGFL4mVlGChUCkzzhadXAPOIzvpE';

// ─── Firestore 読み書き ───

function postsRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SOCIAL_POSTS_COLLECTION);
}

function queueKeysRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SOCIAL_QUEUE_KEYS_COLLECTION);
}

function toIsoString(value: unknown): string | null {
  const timestamp = value as { toDate?: () => Date } | undefined;
  return timestamp?.toDate?.().toISOString() ?? null;
}

function mapSocialPost(
  id: string,
  data: FirebaseFirestore.DocumentData,
): SocialPost {
  const photoUrls = Array.isArray(data.photoUrls)
    ? data.photoUrls.filter((url): url is string => typeof url === 'string')
    : [];
  return {
    id,
    text: String(data.text ?? ''),
    photoUrls,
    status:
      data.status === 'posted'
        ? 'posted'
        : data.status === 'skipped'
          ? 'skipped'
          : 'queued',
    sourceThemePostId:
      typeof data.sourceThemePostId === 'string' && data.sourceThemePostId
        ? data.sourceThemePostId
        : null,
    authorName: typeof data.authorName === 'string' ? data.authorName : '',
    createdAt: toIsoString(data.createdAt),
    postedAt: toIsoString(data.postedAt),
    postedUrl:
      typeof data.postedUrl === 'string' && data.postedUrl
        ? data.postedUrl
        : null,
  };
}

/**
 * お題の投稿をキュー（投稿待ち）に入れる。
 * お題の投稿自体（themePosts）とは別ドキュメントで持つため、
 * キュー側の見送り・削除がお題の表示に影響することはない。
 */
export async function enqueueThemePostForSocial(
  db: Firestore,
  eventId: string,
  input: { themePostId: string; authorName: string; text: string },
): Promise<SocialPost> {
  const ref = postsRef(db, eventId).doc();
  await ref.set({
    text: input.text,
    photoUrls: [],
    status: 'queued',
    sourceThemePostId: input.themePostId,
    authorName: input.authorName,
    createdAt: FieldValue.serverTimestamp(),
    postedAt: null,
    postedUrl: null,
  });
  const snap = await ref.get();
  return mapSocialPost(snap.id, snap.data() ?? {});
}

/**
 * 主催者が手動で投稿を作成してキュー（投稿待ち）に入れる。
 * お題経由ではないため sourceThemePostId は null、authorName は空文字。
 * snsPostEnabled はお題の自動投入だけを制御し、手動作成は対象外
 * （町おこしと同じ。作る操作自体が主催者の意思表示）。
 */
export async function createSocialPost(
  db: Firestore,
  eventId: string,
  value: ParsedSocialPostInput,
): Promise<SocialPost> {
  const ref = postsRef(db, eventId).doc();
  await ref.set({
    text: value.text,
    photoUrls: value.photoUrls,
    status: 'queued',
    sourceThemePostId: null,
    authorName: '',
    createdAt: FieldValue.serverTimestamp(),
    postedAt: null,
    postedUrl: null,
  });
  const snap = await ref.get();
  return mapSocialPost(snap.id, snap.data() ?? {});
}

/**
 * チャットのトーク一覧（ハブ）の「SNS投稿」から作るキュー投稿。
 * 参拝者・出店者が自分の名前で投稿する手動投稿として、投稿待ち
 * （queued）に入れる。以後の扱いはお題由来・主催者作成の投稿と
 * 同じ（確認フィルター→主催者の Muse が投稿）。
 * PR #48 の createSocialPost（主催者作成用）と同じ保存形で、
 * authorName を持てるようにした参拝者/出店者向け版。
 */
export async function createVisitorSocialPost(
  db: Firestore,
  eventId: string,
  input: ParsedSocialPostInput & { authorName: string },
): Promise<SocialPost> {
  const ref = postsRef(db, eventId).doc();
  await ref.set({
    text: input.text,
    photoUrls: input.photoUrls,
    status: 'queued',
    sourceThemePostId: null,
    authorName: input.authorName,
    createdAt: FieldValue.serverTimestamp(),
    postedAt: null,
    postedUrl: null,
  });
  const snap = await ref.get();
  return mapSocialPost(snap.id, snap.data() ?? {});
}

/** 特設サイトの SNS 枠が公開 API で返す投稿の最大件数（新しい順）。 */
export const MAX_PUBLIC_SOCIAL_POSTS = 50;

/**
 * 特設サイトの SNS 枠に出す投稿の選別（純粋関数）。
 * 入力は新しい順（listSocialPosts の出力）前提で、その順を保つ。
 * 可視ルール:
 * - 主催者が投稿作成フォームで作った手動投稿だけ（sourceThemePostId
 *   が null）。お題由来のキュー投稿はサイトのお題枠に出るため、
 *   SNS 枠には出さない（二重表示の回避）。
 * - 見送り（skipped）は出さない（主催者が「出さない」と決めたもの）。
 *   投稿待ち（queued）と投稿済み（posted）は出す。削除済みは
 *   ドキュメント自体が無いため自然に対象外。
 */
export function selectPublicSocialPosts(posts: SocialPost[]): SocialPost[] {
  return posts
    .filter(
      (post) => post.sourceThemePostId === null && post.status !== 'skipped',
    )
    .slice(0, MAX_PUBLIC_SOCIAL_POSTS);
}

/** 特設サイトの SNS 枠用の公開投稿（新しい順）。 */
export async function listPublicSocialPosts(
  db: Firestore,
  eventId: string,
): Promise<SocialPost[]> {
  return selectPublicSocialPosts(await listSocialPosts(db, eventId));
}

/** イベントの全キュー投稿（管理画面用、投稿済み・見送りも含む、新しい順）。 */
export async function listSocialPosts(
  db: Firestore,
  eventId: string,
): Promise<SocialPost[]> {
  const snap = await postsRef(db, eventId).get();
  return sortSocialPostsNewestFirst(
    snap.docs.map((doc) => mapSocialPost(doc.id, doc.data())),
  );
}

/** 投稿待ち（queued）だけを古い順に返す。Muse 用キューの実体。 */
export async function listQueuedPosts(
  db: Firestore,
  eventId: string,
): Promise<SocialPost[]> {
  const snap = await postsRef(db, eventId)
    .where('status', '==', 'queued')
    .get();
  return sortSocialPostsOldestFirst(
    snap.docs.map((doc) => mapSocialPost(doc.id, doc.data())),
  );
}

export type SkipSocialPostResult =
  | { ok: true; post: SocialPost }
  | { ok: false; status: number; error: string };

/**
 * キューの投稿を「見送り」にする（主催者の判断で投稿しない）。
 * 投稿済みのものは見送りにできない。既に見送りなら冪等に成功を返す。
 */
export async function skipSocialPost(
  db: Firestore,
  eventId: string,
  postId: string,
): Promise<SkipSocialPostResult> {
  const ref = postsRef(db, eventId).doc(postId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '投稿が見つかりません' };
  }
  const current = mapSocialPost(snap.id, snap.data() ?? {});
  if (current.status === 'posted') {
    return {
      ok: false,
      status: 409,
      error: '投稿済みの投稿は見送りにできません',
    };
  }
  if (current.status === 'skipped') {
    return { ok: true, post: current };
  }
  await ref.update({ status: 'skipped' });
  const updated = await ref.get();
  return { ok: true, post: mapSocialPost(updated.id, updated.data() ?? {}) };
}

export type DeleteSocialPostResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/** キュー投稿の削除。投稿済みでないものだけ削除できる（お題の投稿自体は残る）。 */
export async function deleteQueuedPost(
  db: Firestore,
  eventId: string,
  postId: string,
): Promise<DeleteSocialPostResult> {
  const ref = postsRef(db, eventId).doc(postId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '投稿が見つかりません' };
  }
  if (snap.data()?.status === 'posted') {
    return {
      ok: false,
      status: 409,
      error: '投稿済みの投稿は削除できません',
    };
  }
  await ref.delete();
  return { ok: true };
}

export type MarkPostPostedResult =
  | { ok: true; post: SocialPost; alreadyPosted: boolean }
  | { ok: false; status: number; error: string };

/**
 * 投稿を「投稿済み」にする（Muse の完了報告）。
 * 既に投稿済みなら、そのまま成功を返す（冪等。postedAt / postedUrl は
 * 最初の報告のものを保持する）。
 */
export async function markPostPosted(
  db: Firestore,
  eventId: string,
  postId: string,
  postedUrl: string | null,
): Promise<MarkPostPostedResult> {
  const ref = postsRef(db, eventId).doc(postId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '投稿が見つかりません' };
  }
  const current = mapSocialPost(snap.id, snap.data() ?? {});
  if (current.status === 'posted') {
    return { ok: true, post: current, alreadyPosted: true };
  }
  await ref.update({
    status: 'posted',
    postedAt: FieldValue.serverTimestamp(),
    postedUrl,
  });
  const updated = await ref.get();
  return {
    ok: true,
    post: mapSocialPost(updated.id, updated.data() ?? {}),
    alreadyPosted: false,
  };
}

// ─── 連携キー（Firestore） ───

/**
 * 連携キーを発行する。画面へ出すのは連携URLトークンだけ（キー平文は
 * 連携URL本文の表示猶予内でのみ見え、発行APIの応答には含めない）。
 * ドキュメントにはキーのハッシュと、トークンのハッシュ・暗号化された
 * キーだけを保存する。
 */
export async function issueQueueKey(
  db: Firestore,
  eventId: string,
  now: Date = new Date(),
): Promise<QueueKeyMaterial> {
  const material = generateQueueKeyMaterial();
  const keyHash = await hashQueueKey(material.key);
  const connect = createAiConnectToken({
    kind: 'social',
    eventId,
    keyId: material.keyId,
    key: material.key,
    now,
  });
  await queueKeysRef(db, eventId).doc(material.keyId).set({
    keyHash,
    ...connect.fields,
    createdAt: FieldValue.serverTimestamp(),
    revokedAt: null,
  });
  return {
    ...material,
    connectToken: connect.token,
    connectExpiresAt: connect.expiresAt,
  };
}

function mapQueueKeySummary(
  id: string,
  data: FirebaseFirestore.DocumentData,
): SocialQueueKeySummary {
  const revokedAt = toIsoString(data.revokedAt);
  return {
    id,
    createdAt: toIsoString(data.createdAt),
    revokedAt,
    revoked: revokedAt !== null,
  };
}

/** 発行済みキーのメタ情報一覧（平文・ハッシュは出さない、新しい順）。 */
export async function listQueueKeys(
  db: Firestore,
  eventId: string,
): Promise<SocialQueueKeySummary[]> {
  const snap = await queueKeysRef(db, eventId).get();
  return snap.docs
    .map((doc) => mapQueueKeySummary(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** キーを失効させる。存在しなければ false。 */
export async function revokeQueueKey(
  db: Firestore,
  eventId: string,
  keyId: string,
): Promise<boolean> {
  const ref = queueKeysRef(db, eventId).doc(keyId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  if (snap.data()?.revokedAt) return true;
  await ref.update({ revokedAt: FieldValue.serverTimestamp() });
  return true;
}

/**
 * Muse 用 API のキー認証。イベントの有効な（未失効の）キーの
 * いずれかと一致すれば true。一致するキーが1件も無い場合はダミー照合で
 * 時間を均し、「キーが発行されているか」を時間差で推測させない。
 */
export async function verifyQueueKey(
  db: Firestore,
  eventId: string,
  presented: string | null | undefined,
): Promise<boolean> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return false;
  const snap = await queueKeysRef(db, eventId).get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return !data.revokedAt && typeof data.keyHash === 'string' && data.keyHash;
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_QUEUE_KEY_HASH);
    return false;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      return true;
    }
  }
  return false;
}
