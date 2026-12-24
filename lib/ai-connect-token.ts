// lib/ai-connect-token.ts
// AI連携URL（/ai-connect/{token}）の1回限りトークン基盤
// （2026-12-24 石井さん決定）。
//
// 仕様:
// - 発行画面に出るのはキーそのものではなく、キーとは別の1回限り
//   トークン入りのURLだけ。最初に開いた1回だけ、元の接続メッセージ
//   そのもの（ガイドURL・実ID入りベースURL・実キー・進め方）が返り、
//   その時点で消費される（2回目以降は何も返らない）。
// - 発行から24時間で期限切れ。消費済み・期限切れ・失効・不存在は
//   区別せず、呼び出し側は一律 404 を返す。
// - トークンはハッシュ（SHA-256）だけをドキュメントIDとして保存する。
//   キー平文は保存しない: トークンから導いた鍵で AES-256-GCM 暗号化した
//   暗号文だけを持ち、開いた時に提示されたトークンで復号する。
//   DBが漏れても、トークン無しではキーは取り出せない。
// - 消費はトランザクションで原子的に行う（同時アクセスでも1回だけ）。
//   消費時に暗号文は消す。キー失効後は開けない（キー側も確認する）。
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

export const AI_CONNECT_TOKENS_COLLECTION = 'aiConnectTokens';

/** 連携URLの有効期限（発行から24時間）。 */
export const AI_CONNECT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export type AiConnectTokenKind = 'organizer' | 'exhibitor';

/** 出店者・広告主の区別（接続メッセージの文面を元の形で出すため）。 */
export type AiConnectExhibitorKind = 'shop' | 'advertiser';

export interface AiConnectTokenMaterial {
  /** URLに入る平文トークン（発行直後の画面にだけ出す）。 */
  token: string;
  /** 保存用ドキュメント（IDはトークンのハッシュ）。 */
  docId: string;
  cipher: string;
  expiresAt: Date;
}

export function aiConnectTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function cipherKey(token: string): Buffer {
  return createHash('sha256')
    .update(`ai-connect-token:${token}`, 'utf8')
    .digest();
}

/** キー平文をトークン由来の鍵で暗号化する（純粋関数）。 */
export function encryptAiConnectKey(token: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cipherKey(token), iv);
  const body = Buffer.concat([
    cipher.update(key, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, body].map((b) => b.toString('base64url')).join('.');
}

/** 暗号文をトークンで復号する。トークンが違えば null（純粋関数）。 */
export function decryptAiConnectKey(
  token: string,
  cipherText: string,
): string | null {
  try {
    const [iv, tag, body] = cipherText
      .split('.')
      .map((part) => Buffer.from(part, 'base64url'));
    if (!iv || !tag || !body) return null;
    const decipher = createDecipheriv('aes-256-gcm', cipherKey(token), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(body),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** 新しい1回限りトークンの素材を生成する（純粋関数）。 */
export function createAiConnectTokenMaterial(
  key: string,
  now: Date = new Date(),
): AiConnectTokenMaterial {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    docId: aiConnectTokenHash(token),
    cipher: encryptAiConnectKey(token, key),
    expiresAt: new Date(now.getTime() + AI_CONNECT_TOKEN_TTL_MS),
  };
}

export type AiConnectTokenState =
  | {
      ok: true;
      kind: AiConnectTokenKind;
      eventId: string;
      keyId: string;
      cipher: string;
      exhibitorId: string | null;
      exhibitorKind: AiConnectExhibitorKind | null;
    }
  | { ok: false };

/**
 * 保存済みトークンドキュメントが今開ける状態か判定する（純粋関数）。
 * 消費済み・期限切れ・形式不正はすべて ok:false（理由は分けない）。
 */
export function evaluateAiConnectToken(
  data: FirebaseFirestore.DocumentData | undefined,
  now: Date,
): AiConnectTokenState {
  if (!data) return { ok: false };
  if (data.consumedAt) return { ok: false };
  const expiresAt = (data.expiresAt as { toDate?: () => Date } | undefined)
    ?.toDate?.();
  if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
    return { ok: false };
  }
  if (
    (data.kind !== 'organizer' && data.kind !== 'exhibitor') ||
    typeof data.eventId !== 'string' ||
    !data.eventId ||
    typeof data.keyId !== 'string' ||
    !data.keyId ||
    typeof data.cipher !== 'string' ||
    !data.cipher
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    kind: data.kind,
    eventId: data.eventId,
    keyId: data.keyId,
    cipher: data.cipher,
    exhibitorId:
      typeof data.exhibitorId === 'string' && data.exhibitorId
        ? data.exhibitorId
        : null,
    exhibitorKind:
      data.exhibitorKind === 'shop' || data.exhibitorKind === 'advertiser'
        ? data.exhibitorKind
        : null,
  };
}

/** キー発行と同時にトークンドキュメントを書くための参照とデータ。 */
export function aiConnectTokenDoc(
  db: Firestore,
  material: AiConnectTokenMaterial,
  tie: {
    kind: AiConnectTokenKind;
    eventId: string;
    keyId: string;
    exhibitorId?: string | null;
    exhibitorKind?: AiConnectExhibitorKind | null;
  },
) {
  return {
    ref: db.collection(AI_CONNECT_TOKENS_COLLECTION).doc(material.docId),
    data: {
      kind: tie.kind,
      eventId: tie.eventId,
      keyId: tie.keyId,
      exhibitorId: tie.exhibitorId ?? null,
      exhibitorKind: tie.exhibitorKind ?? null,
      cipher: material.cipher,
      expiresAt: Timestamp.fromDate(material.expiresAt),
      consumedAt: null,
      createdAt: Timestamp.now(),
    },
  };
}

export interface ConsumedAiConnectToken {
  kind: AiConnectTokenKind;
  eventId: string;
  key: string;
  /** 出店者・広告主トークンのみ（接続メッセージに明示するID・区別）。 */
  exhibitorId: string | null;
  exhibitorKind: AiConnectExhibitorKind | null;
}

/**
 * トークンを消費してキー平文を取り出す。開けない場合は理由を分けず
 * null。消費（consumedAt 記録＋暗号文削除）と失効確認は
 * トランザクションで原子的に行うため、同時アクセスでも成功は1回だけ。
 */
export async function consumeAiConnectToken(
  db: Firestore,
  presented: string | null | undefined,
  now: Date = new Date(),
): Promise<ConsumedAiConnectToken | null> {
  const token = typeof presented === 'string' ? presented.trim() : '';
  if (!token) return null;
  const ref = db
    .collection(AI_CONNECT_TOKENS_COLLECTION)
    .doc(aiConnectTokenHash(token));
  const consumed = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return null;
    const state = evaluateAiConnectToken(snap.data(), now);
    if (!state.ok) return null;
    // 紐づくキーが失効していたら開けない。
    const keyCollection =
      state.kind === 'organizer' ? 'aiEditKeys' : 'exhibitorAiKeys';
    const keySnap = await transaction.get(
      db
        .collection('events')
        .doc(state.eventId)
        .collection(keyCollection)
        .doc(state.keyId),
    );
    if (!keySnap.exists || keySnap.data()?.revokedAt) return null;
    // 出店者・広告主の接続メッセージを元の文面で出すため、IDと区別
    // （お店／広告）を揃える。トークンに無い旧発行分は、キーと
    // 出店者レコードから引く。
    let exhibitorId = state.exhibitorId;
    let exhibitorKind = state.exhibitorKind;
    if (state.kind === 'exhibitor' && (!exhibitorId || !exhibitorKind)) {
      const keyExhibitorId = keySnap.data()?.exhibitorId;
      if (!exhibitorId && typeof keyExhibitorId === 'string' && keyExhibitorId) {
        exhibitorId = keyExhibitorId;
      }
      if (!exhibitorKind && exhibitorId) {
        const exhibitorSnap = await transaction.get(
          db
            .collection('events')
            .doc(state.eventId)
            .collection('exhibitors')
            .doc(exhibitorId),
        );
        exhibitorKind =
          exhibitorSnap.data()?.kind === 'advertiser'
            ? 'advertiser'
            : 'shop';
      }
    }
    transaction.update(ref, {
      consumedAt: Timestamp.fromDate(now),
      cipher: null,
    });
    return { ...state, exhibitorId, exhibitorKind };
  });
  if (!consumed) return null;
  const key = decryptAiConnectKey(token, consumed.cipher);
  if (!key) return null;
  return {
    kind: consumed.kind,
    eventId: consumed.eventId,
    key,
    exhibitorId: consumed.exhibitorId,
    exhibitorKind: consumed.exhibitorKind,
  };
}
