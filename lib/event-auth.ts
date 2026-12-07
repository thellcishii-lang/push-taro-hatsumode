// lib/event-auth.ts
// EVENT の API 用認証ヘルパー。
// 既存の店舗向け API（coupon-history 等）と同じ方式:
// Authorization: Bearer <Firebase IDトークン> を検証して uid を返す。
import { authAdmin } from './firebase-admin';
import { exhibitorSessionUid } from './exhibitor-access';

export async function getUidFromRequest(
  request: Request,
): Promise<string | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    return decoded.uid;
  } catch {
    return null;
  }
}

/** 出店者セッション（カスタムトークン）のクレームから復元した所属。 */
export interface ExhibitorSession {
  eventId: string;
  exhibitorId: string;
}

export interface RequestAuth {
  uid: string;
  /** 出店者セッションなら所属イベントと出店者 ID。通常ログインは null。 */
  exhibitor: ExhibitorSession | null;
}

/**
 * ID トークンを検証し、uid と出店者セッション情報を返す。
 * 出店者セッションは、ログイン API が発行したカスタムトークン由来のものだけを
 * 認める：role クレームが 'exhibitor' で、eventId / exhibitorId クレームと
 * 合成 uid が一致する場合に限る（自称クレームだけでは通さない）。
 */
export async function getRequestAuth(
  request: Request,
): Promise<RequestAuth | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    const claims = decoded as unknown as Record<string, unknown>;
    let exhibitor: ExhibitorSession | null = null;
    const claimEventId = claims.eventId;
    const claimExhibitorId = claims.exhibitorId;
    if (
      claims.role === 'exhibitor' &&
      typeof claimEventId === 'string' &&
      typeof claimExhibitorId === 'string' &&
      decoded.uid === exhibitorSessionUid(claimEventId, claimExhibitorId)
    ) {
      exhibitor = { eventId: claimEventId, exhibitorId: claimExhibitorId };
    }
    return { uid: decoded.uid, exhibitor };
  } catch {
    return null;
  }
}

import { NextResponse } from 'next/server';
import { EventConfig } from './event';
import { getEvent } from './event-store';
import { db } from './firebase-admin';
import {
  consumeAiEditQuota,
  findAiEditKeyEvent,
  verifyAiEditKey,
} from './event-ai-edit';
import {
  consumeExhibitorAiKeyQuota,
  findExhibitorAiKey,
} from './exhibitor-ai-key';
import { getExhibitor, type EventExhibitor } from './event-coupon';
import { findOrganizerByOwnerUid, shouldBlockForPasswordChange } from './organizers';

/**
 * 初回パスワード変更ゲート。
 * 契約者レコードがあり mustChangePassword が立っている間は、
 * 変更系 API を 403 で止める。契約者レコードが無いユーザー
 * （運営アカウント、手動作成のアカウント）は対象外。
 * ブロックすべき場合は NextResponse を、そうでなければ null を返す。
 */
export async function passwordChangeBlock(
  uid: string,
): Promise<NextResponse | null> {
  const organizer = await findOrganizerByOwnerUid(uid);
  if (!shouldBlockForPasswordChange(organizer)) return null;
  return NextResponse.json(
    { error: 'パスワード変更が必要です' },
    { status: 403 },
  );
}

/**
 * 主催者本人のイベントだけを対象にする API 用ガード。
 * 認証なし=401、イベントなし=404、他人のイベント=403 を返す。
 * 本人確認のあと、初回パスワード変更が未完了なら 403 で止める。
 */
export async function requireEventOwner(
  request: Request,
  eventId: string,
): Promise<
  | { uid: string; event: EventConfig }
  | { error: NextResponse }
> {
  const uid = await getUidFromRequest(request);
  if (!uid) {
    return { error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }) };
  }
  const event = await getEvent(eventId);
  if (!event) {
    return { error: NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 }) };
  }
  if (event.ownerUid !== uid) {
    return { error: NextResponse.json({ error: '権限がありません' }, { status: 403 }) };
  }
  const block = await passwordChangeBlock(uid);
  if (block) return { error: block };
  return { uid, event };
}

/**
 * AI編集キー版のガード（/api/ai/v1/... 用）。
 * ヘッダ X-AI-Key をイベントの aiEditKeys と照合する。キーは発行した
 * 主催者のイベントにだけ効く（キーの置き場所がイベント配下なので、
 * 他のイベントのキーでは構造的に通らない）。
 * - イベントなし=404、キーなし・不一致・失効済み=401
 * - 契約直後の初回パスワード変更が未完了なら 403
 *   （所有者の整理レコードで判定する。requireEventOwner と同じゲート）
 * - キー単位のレート制限（lib/event-ai-edit.ts）を超えたら 429
 * エラーメッセージは、AI が読み直して主催者に伝えられるよう文章で返す。
 */
export async function requireAiEditKey(
  request: Request,
  eventId: string,
): Promise<
  | { keyId: string; keyLabel: string; event: EventConfig }
  | { error: NextResponse }
> {
  const event = await getEvent(eventId);
  if (!event) {
    return {
      error: NextResponse.json(
        { error: 'イベントが見つかりません。イベントIDを確認してください。' },
        { status: 404 },
      ),
    };
  }
  const presented = request.headers.get('X-AI-Key');
  const verified = await verifyAiEditKey(db, eventId, presented);
  if (!verified) {
    return {
      error: NextResponse.json(
        {
          error:
            'AI編集キーが正しくありません。キーが失効している可能性があるため、主催者に管理画面でキーの状態を確認してもらってください。',
        },
        { status: 401 },
      ),
    };
  }
  const block = await passwordChangeBlock(event.ownerUid);
  if (block) return { error: block };
  const quota = await consumeAiEditQuota(db, eventId, verified.keyId);
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return { keyId: verified.keyId, keyLabel: verified.label, event };
}

/**
 * AI編集キー版のガード（発見エンドポイント GET /api/ai/v1/events 用）。
 * イベントIDをパスに含まない入口: キー単体から所属イベントを特定する
 * （lib/event-ai-edit.ts の findAiEditKeyEvent）。主催者がイベントIDを
 * 知らなくてよいための入口で、ゲートは requireAiEditKey と同じ
 * （キー不一致・失効済み=401、パスワード変更未完了=403、
 * レート制限超過=429）。
 */
export async function requireAiEditKeyDiscovery(
  request: Request,
): Promise<
  | { keyId: string; keyLabel: string; event: EventConfig }
  | { error: NextResponse }
> {
  const presented = request.headers.get('X-AI-Key');
  const resolved = await findAiEditKeyEvent(db, presented);
  if (!resolved) {
    return {
      error: NextResponse.json(
        {
          error:
            'AI編集キーが正しくありません。キーが失効している可能性があるため、主催者に管理画面でキーの状態を確認してもらってください。',
        },
        { status: 401 },
      ),
    };
  }
  const event = await getEvent(resolved.eventId);
  if (!event) {
    return {
      error: NextResponse.json(
        { error: 'イベントが見つかりません。' },
        { status: 404 },
      ),
    };
  }
  const block = await passwordChangeBlock(event.ownerUid);
  if (block) return { error: block };
  const quota = await consumeAiEditQuota(db, resolved.eventId, resolved.keyId);
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return { keyId: resolved.keyId, keyLabel: resolved.label, event };
}
/**
 * 出店者・広告主の自分専用キー版のガード（/api/ai/v1/me/... 用）。
 * パスにイベントID・出店者IDを含めず、キー単体から所属を特定する
 * （lib/exhibitor-ai-key.ts の findExhibitorAiKey）。キーが指す
 * 出店者本人のレコードだけが対象になり、他の出店者やイベント設定には
 * 構造的に触れない。
 * - キーなし・不一致・失効済み=401、出店者が削除済み=401
 * - レート制限（主催者キーと同じ上限）を超えたら 429
 * 主催者の初回パスワード変更ゲートは、出店者キーには適用しない
 * （キーは主催者ではなく出店者本人の権限で動くため）。
 */
export async function requireExhibitorAiKey(
  request: Request,
): Promise<
  | {
      keyId: string;
      keyLabel: string;
      eventId: string;
      event: EventConfig;
      exhibitor: EventExhibitor;
    }
  | { error: NextResponse }
> {
  const presented = request.headers.get('X-AI-Key');
  const resolved = await findExhibitorAiKey(db, presented);
  if (!resolved) {
    return {
      error: NextResponse.json(
        {
          error:
            'キーが正しくありません。キーが失効している可能性があるため、出店者画面（消込画面）のAI連携でキーの状態を確認してください。',
        },
        { status: 401 },
      ),
    };
  }
  const event = await getEvent(resolved.eventId);
  const exhibitor = event
    ? await getExhibitor(resolved.eventId, resolved.exhibitorId)
    : null;
  if (!event || !exhibitor) {
    return {
      error: NextResponse.json(
        {
          error:
            'このキーの出店者が見つかりません。出店者画面のAI連携でキーを発行し直してください。',
        },
        { status: 401 },
      ),
    };
  }
  const quota = await consumeExhibitorAiKeyQuota(
    db,
    resolved.eventId,
    resolved.keyId,
  );
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return {
    keyId: resolved.keyId,
    keyLabel: resolved.label,
    eventId: resolved.eventId,
    event,
    exhibitor,
  };
}
