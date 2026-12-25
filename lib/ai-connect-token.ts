// lib/ai-connect-token.ts
// AI連携URL（/ai-connect/{token}）のトークン基盤（DX-taro と同じ入口）。
//
// 仕様（2026-12-24 石井さん指定、Dola 接続確認に基づく）:
// - 連携URL自体が API ベースURL。続きにパス（/setup-status 等）を
//   付けて叩く形で、認証ヘッダーは不要（URL自体が鍵。サーバー側で
//   キーを復号して内部APIへ中継する）。
// - ページ本文は最初に開いてから30分以内なら何度でも開ける。30分を
//   過ぎると本文は表示されなくなるが、ベースURLでの接続はキーが
//   失効するまで使える。発行から24時間以内に一度も開かれなければ
//   期限切れ（理由を区別しない同じ404）。
// - URLに入るのは生キーではなく、キーとは別のトークン。トークンは
//   ドットの無い base64url 1文字列（種別・イベントID・キーID・
//   秘密を包む）で、秘密部分のハッシュ（connectTokenHash）だけを
//   キーのドキュメントに保存する。場所を示す値が入っているため、
//   索引追加なしに対象ドキュメントへ直接辿れる。旧形式（ドット区切り）
//   も読み取りだけ受け付ける。
// - キー平文はサーバーに保存しない。代わりに、トークンの秘密部分から
//   導いた鍵で暗号化したキー（connectKeyCipher、AES-256-GCM）だけを
//   保存する。DBだけが漏れても秘密部分が無ければ復号できない。
// - 最初に開いた時刻（connectOpenedAt）はトランザクションで1回だけ
//   記録する（30分の本文表示猶予の起点）。
// - 旧形式（#157/#158 の1回限りトークン、aiConnectTokens コレクション
//   保存・ドットの無い43文字）も読み取り互換を残す: 未消費のものは
//   同じ30分猶予・ベースURL接続の形で開ける。消費済み（暗号文削除済み）
//   は従来どおり開けない。
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

/** 連携URLを最初に開くまでの有効期間（発行から24時間）。 */
export const AI_CONNECT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/** ページ本文を表示する猶予（最初に開いてから30分）。 */
export const AI_CONNECT_PAGE_WINDOW_MS = 30 * 60 * 1000;

export type AiConnectKind = 'organizer' | 'exhibitor' | 'social';

/** キーのドキュメントに保存する連携URLまわりの項目。 */
export interface AiConnectTokenFields {
  connectTokenHash: string;
  connectKeyCipher: string;
  connectExpiresAt: Date;
  connectOpenedAt: null;
  /** 旧仕様（1回限り）の残置項目。新規発行では常に null。 */
  connectConsumedAt: null;
}

export interface AiConnectTokenMaterial {
  /** 連携URLのパスに入れるトークン（発行直後に一度だけ画面へ出す）。 */
  token: string;
  /** 期限（ISO文字列）。 */
  expiresAt: string;
  /** キーのドキュメントへ保存する項目。 */
  fields: AiConnectTokenFields;
}

export interface ParsedAiConnectToken {
  kind: AiConnectKind;
  eventId: string;
  keyId: string;
  secret: string;
}

export interface OpenedAiConnectToken {
  kind: AiConnectKind;
  eventId: string;
  keyId: string;
  /** 復号したキー平文（本文表示猶予内と内部中継でのみ使う）。 */
  key: string;
  /** 最初に開いた時刻（30分の本文表示猶予の起点）。 */
  openedAt: Date;
  /** ページ本文（キー入り）を表示してよい期間内か。 */
  bodyVisible: boolean;
  /**
   * 出店者・広告主の区別（kind が 'exhibitor' のときだけ）。
   * 連携URLの本文（接続メッセージ）の文面をお店用／広告用に
   * 出し分けるために、同じトランザクションで出店者ドキュ
   * メントの kind を読む。読めない場合は 'shop'（旧ドキュメントの
   * 既定と同じ）。
   */
  exhibitorKind?: 'shop' | 'advertiser';
  /** 出店者・広告主ID（kind が 'exhibitor' のときだけ、読めれば）。 */
  exhibitorId?: string | null;
}

/** 旧名の互換エイリアス。 */
export type ConsumedAiConnectToken = OpenedAiConnectToken;

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** トークン秘密部分の検索・照合用ハッシュ（純粋関数）。 */
export function aiConnectTokenHash(secret: string): string {
  return sha256(secret).toString('hex');
}

function encryptKey(secret: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sha256(secret), iv);
  const body = Buffer.concat([
    cipher.update(key, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    body.toString('base64url'),
  ].join('.');
}

/** 暗号化されたキーをトークンの秘密部分で復号する（純粋関数）。 */
export function decryptAiConnectKey(
  secret: string,
  cipherText: string,
): string | null {
  const parts = cipherText.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      sha256(secret),
      Buffer.from(parts[1], 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parts[3], 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    return plain || null;
  } catch {
    return null;
  }
}

/**
 * 発行直後のキーに対する連携トークンを生成する（純粋関数）。
 * 戻り値の token は一度だけ画面へ出し、保存するのは fields だけ。
 */
export function createAiConnectToken(input: {
  kind: AiConnectKind;
  eventId: string;
  keyId: string;
  key: string;
  now?: Date;
}): AiConnectTokenMaterial {
  const now = input.now ?? new Date();
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + AI_CONNECT_TOKEN_TTL_MS);
  // ドットの無い1文字列にする（リンク解析で切れない形。DX-taro と同じ）。
  const token = Buffer.from(
    JSON.stringify([
      input.kind === 'organizer' ? 'o' : input.kind === 'exhibitor' ? 's' : 'q',
      input.eventId,
      input.keyId,
      secret,
    ]),
    'utf8',
  ).toString('base64url');
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    fields: {
      connectTokenHash: aiConnectTokenHash(secret),
      connectKeyCipher: encryptKey(secret, input.key),
      connectExpiresAt: expiresAt,
      connectOpenedAt: null,
      connectConsumedAt: null,
    },
  };
}

/** トークンの形を読み解く（純粋関数）。形から外れるものは null。 */
export function parseAiConnectToken(
  raw: string | null | undefined,
): ParsedAiConnectToken | null {
  const token = typeof raw === 'string' ? raw.trim() : '';
  if (!token || token.length > 600 || /\s/.test(token)) return null;
  // 新形式: ドットの無い base64url 1文字列（JSON 配列を包む）。
  if (!token.includes('.')) {
    if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!Array.isArray(decoded) || decoded.length !== 4) return null;
    const [kindPart, eventId, keyId, secret] = decoded as unknown[];
    if (kindPart !== 'o' && kindPart !== 's' && kindPart !== 'q') return null;
    if (typeof eventId !== 'string' || typeof keyId !== 'string' || typeof secret !== 'string') return null;
    if (!/^(aikey|qkey)_[0-9a-f]{18}$/.test(keyId)) return null;
    if ((kindPart === 'q') !== keyId.startsWith('qkey_')) return null;
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
    if (!eventId || eventId.length > 200 || eventId.includes('/')) return null;
    // 正規形だけ受ける（同じ内容の別表記を弾く）。
    const canonical = Buffer.from(
      JSON.stringify([kindPart, eventId, keyId, secret]),
      'utf8',
    ).toString('base64url');
    if (canonical !== token) return null;
    return {
      kind: kindPart === 'o' ? 'organizer' : kindPart === 's' ? 'exhibitor' : 'social',
      eventId,
      keyId,
      secret,
    };
  }
  // 旧形式（ドット区切り）: 発行済みURLの読み取り互換だけ残す。
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [kindPart, eventPart, keyId, secret] = parts;
  if (kindPart !== 'o' && kindPart !== 's') return null;
  if (!/^aikey_[0-9a-f]{18}$/.test(keyId)) return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  let eventId = '';
  try {
    eventId = Buffer.from(eventPart, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (
    !eventId ||
    eventId.length > 200 ||
    eventId.includes('/') ||
    Buffer.from(eventId, 'utf8').toString('base64url') !== eventPart
  ) {
    return null;
  }
  return {
    kind: kindPart === 'o' ? 'organizer' : 'exhibitor',
    eventId,
    keyId,
    secret,
  };
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const timestamp = value as { toDate?: () => Date } | undefined;
  if (typeof timestamp?.toDate === 'function') {
    const date = timestamp.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/**
 * キーのドキュメントに対して、提示された秘密部分で連携URLを
 * 使えるかを判定する（純粋関数）。使える場合だけ復号したキーと
 * 最初に開いた時刻（未開封なら null）を返す。
 * 失効済み・未開封のまま24時間経過・ハッシュ不一致・暗号文なしは
 * すべて null（理由を区別しない）。一度開いた後は、本文表示猶予
 * （30分）を過ぎてもベースURLでの接続は失効まで使える。
 */
export function evaluateAiConnectAccess(
  data: FirebaseFirestore.DocumentData | undefined,
  secret: string,
  now: Date = new Date(),
): { key: string; openedAt: Date | null } | null {
  if (!data) return null;
  if (data.revokedAt) return null;
  const openedAt = toDate(data.connectOpenedAt);
  if (!openedAt) {
    const expiresAt = toDate(data.connectExpiresAt);
    if (!expiresAt || expiresAt.getTime() <= now.getTime()) return null;
  }
  const storedHash =
    typeof data.connectTokenHash === 'string' ? data.connectTokenHash : '';
  const presentedHash = aiConnectTokenHash(secret);
  const stored = Buffer.from(storedHash, 'utf8');
  const presented = Buffer.from(presentedHash, 'utf8');
  if (stored.length !== presented.length || !timingSafeEqual(stored, presented)) {
    return null;
  }
  const cipherText =
    typeof data.connectKeyCipher === 'string' ? data.connectKeyCipher : '';
  if (!cipherText) return null;
  const key = decryptAiConnectKey(secret, cipherText);
  if (!key) return null;
  return { key, openedAt };
}

const COLLECTION_BY_KIND: Record<AiConnectKind, string> = {
  organizer: 'aiEditKeys',
  exhibitor: 'exhibitorAiKeys',
  // SNS AI連携（投稿キュー）の連携キー。案内は連携URL本文へ移した
  // （2026-12-25 石井さん: 「初詣の SNSAI連携のとこも、今はキーしか
  // 出ないから、URL型に変えよう」）。失効（revokedAt）でURLも止まる。
  social: 'socialQueueKeys',
};

/**
 * 旧形式（1回限り・aiConnectTokens 保存）のトークンかどうか。
 * 新形式・旧ドット形式として読めない、ドットの無い43文字だけが対象。
 */
export function isLegacyAiConnectToken(
  raw: string | null | undefined,
): boolean {
  const token = typeof raw === 'string' ? raw.trim() : '';
  return /^[A-Za-z0-9_-]{43}$/.test(token) && !parseAiConnectToken(token);
}

/** 旧形式トークンの保存コレクション（読み取り互換のみ）。 */
export const AI_CONNECT_TOKENS_COLLECTION = 'aiConnectTokens';

function decryptLegacyAiConnectKey(
  token: string,
  cipherText: string,
): string | null {
  try {
    const parts = cipherText.split('.');
    if (parts.length !== 3) return null;
    const [iv, tag, body] = parts.map((part) =>
      Buffer.from(part, 'base64url'),
    );
    const decipher = createDecipheriv(
      'aes-256-gcm',
      sha256(`ai-connect-token:${token}`),
      iv,
    );
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(body),
      decipher.final(),
    ]).toString('utf8');
    return plain || null;
  } catch {
    return null;
  }
}

/**
 * 旧形式トークンを新しい入口の形で開く（読み取り互換）。
 * 未消費のものだけ対象。最初に開いた時刻（openedAt）を1回だけ記録し、
 * 暗号文は消さない（30分を過ぎてもベースURL接続は失効まで使える）。
 * キー失効・未開封のまま24時間経過・消費済みはすべて null。
 */
async function openLegacyAiConnectToken(
  db: Firestore,
  token: string,
  now: Date,
): Promise<OpenedAiConnectToken | null> {
  const ref = db
    .collection(AI_CONNECT_TOKENS_COLLECTION)
    .doc(aiConnectTokenHash(token));
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data || data.consumedAt) return null;
    if (
      (data.kind !== 'organizer' && data.kind !== 'exhibitor') ||
      typeof data.eventId !== 'string' ||
      !data.eventId ||
      typeof data.keyId !== 'string' ||
      !data.keyId ||
      typeof data.cipher !== 'string' ||
      !data.cipher
    ) {
      return null;
    }
    const openedAt = toDate(data.openedAt);
    if (!openedAt) {
      const expiresAt = toDate(data.expiresAt);
      if (!expiresAt || expiresAt.getTime() <= now.getTime()) return null;
    }
    const kind = data.kind as AiConnectKind;
    const keySnap = await transaction.get(
      db
        .collection('events')
        .doc(data.eventId)
        .collection(COLLECTION_BY_KIND[kind])
        .doc(data.keyId),
    );
    if (!keySnap.exists || keySnap.data()?.revokedAt) return null;
    const key = decryptLegacyAiConnectKey(token, data.cipher);
    if (!key) return null;
    let exhibitorId: string | null =
      typeof data.exhibitorId === 'string' && data.exhibitorId
        ? data.exhibitorId
        : null;
    let exhibitorKind: 'shop' | 'advertiser' | undefined;
    if (kind === 'exhibitor') {
      if (!exhibitorId) {
        const keyExhibitorId = keySnap.data()?.exhibitorId;
        if (typeof keyExhibitorId === 'string' && keyExhibitorId) {
          exhibitorId = keyExhibitorId;
        }
      }
      exhibitorKind =
        data.exhibitorKind === 'advertiser' ? 'advertiser' : 'shop';
      if (data.exhibitorKind !== 'shop' && data.exhibitorKind !== 'advertiser' && exhibitorId) {
        const exhibitorSnap = await transaction.get(
          db
            .collection('events')
            .doc(data.eventId)
            .collection('exhibitors')
            .doc(exhibitorId),
        );
        if (exhibitorSnap.data()?.kind === 'advertiser') {
          exhibitorKind = 'advertiser';
        }
      }
    }
    const firstOpenedAt = openedAt ?? now;
    if (!openedAt) {
      transaction.update(ref, { openedAt: now });
    }
    return {
      kind,
      eventId: data.eventId,
      keyId: data.keyId,
      key,
      openedAt: firstOpenedAt,
      bodyVisible:
        now.getTime() - firstOpenedAt.getTime() < AI_CONNECT_PAGE_WINDOW_MS,
      ...(exhibitorKind ? { exhibitorKind, exhibitorId } : {}),
    };
  });
}

/**
 * 連携URLのトークンを開く（ページ表示・API中継の共通入口）。
 * 最初に開いた時刻はトランザクションで1回だけ記録し、本文表示
 * 猶予（最初に開いてから30分）の判定に使う。猶予を過ぎても
 * ベースURLでの接続はキーが失効するまで使えるため、暗号文は消さない。
 */
export async function openAiConnectToken(
  db: Firestore,
  rawToken: string | null | undefined,
  now: Date = new Date(),
): Promise<OpenedAiConnectToken | null> {
  const parsed = parseAiConnectToken(rawToken);
  if (!parsed) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (isLegacyAiConnectToken(token)) {
      return openLegacyAiConnectToken(db, token, now);
    }
    return null;
  }
  const ref = db
    .collection('events')
    .doc(parsed.eventId)
    .collection(COLLECTION_BY_KIND[parsed.kind])
    .doc(parsed.keyId);
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return null;
    const data = snap.data();
    const access = evaluateAiConnectAccess(data, parsed.secret, now);
    if (!access) return null;
    const openedAt = access.openedAt ?? now;
    let exhibitorKind: 'shop' | 'advertiser' | undefined;
    let exhibitorId: string | null = null;
    if (parsed.kind === 'exhibitor') {
      exhibitorKind = 'shop';
      exhibitorId =
        typeof data?.exhibitorId === 'string' && data.exhibitorId
          ? data.exhibitorId
          : null;
      if (exhibitorId) {
        const exhibitorSnap = await transaction.get(
          db
            .collection('events')
            .doc(parsed.eventId)
            .collection('exhibitors')
            .doc(exhibitorId),
        );
        if (exhibitorSnap.exists && exhibitorSnap.data()?.kind === 'advertiser') {
          exhibitorKind = 'advertiser';
        }
      }
    }
    if (!access.openedAt) {
      transaction.update(ref, { connectOpenedAt: now });
    }
    return {
      kind: parsed.kind,
      eventId: parsed.eventId,
      keyId: parsed.keyId,
      key: access.key,
      openedAt,
      bodyVisible:
        now.getTime() - openedAt.getTime() < AI_CONNECT_PAGE_WINDOW_MS,
      ...(exhibitorKind ? { exhibitorKind, exhibitorId } : {}),
    };
  });
}

/** 旧名の互換エイリアス（消費はしない）。 */
export const consumeAiConnectToken = openAiConnectToken;

/** 旧名の互換エイリアス。 */
export type AiConnectTokenKind = AiConnectKind;
export type AiConnectExhibitorKind = 'shop' | 'advertiser';
