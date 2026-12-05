// lib/event-chat.ts
// Push-taro 初詣 のチャット（問い合わせチャット／オープンチャット）の
// モデルと純粋関数、および返信プッシュ通知。
//
// 仕様（2026-12-04 石井さん決定。初詣で試し、後で他製品へ移植）:
// - チャットは2種類: ①問い合わせチャット（1対1・非公開）
//   ②オープンチャット（全員が読み書きできる公開ルーム）。
// - 相手ペアは3つ: 客↔主催者、客↔出店者、出店者↔主催者。
//   それぞれにオンオフがあり、マスター＋表示（画面を出すか）も
//   siteSettings.chat（lib/event-site.ts）で切り替える。
// - 文字だけ（画像なし）。非同期（LINE 形式）で、主催者・出店者が
//   返信したら参拝者へプッシュ通知する。
// - 主催者の AI が AI編集キー経由で自動返信できる（送信者は 'ai'
//   として明示し、画面でも AI 返信と分かるようにする）。
// - 身元は端末認証の memberId のみ。名前・電話番号は集めない
//   （表示名は任意入力で、お題投稿と同じ作法）。
//
// データ配置（events/{eventId} 配下）:
// - chatThreads/{threadId}: 問い合わせのスレッド（相手ペア単位）
// - chatThreads/{threadId}/messages/{messageId}: その発言
// - openChatMessages/{messageId}: オープンチャットの発言（roomId で区別）
// - chatRateLimits/{memberId}: 投稿レート制限のカウンタ
// 読み書きの実体は lib/event-chat-store.ts。ここは検証・変換と
// プッシュ送信（mock テスト可能な形）だけを持つ。

import { db, messaging } from './firebase-admin';
import { isPortalEventMuted } from './portal';
import type { SiteChatSettings } from './event-site';

export const CHAT_THREADS_COLLECTION = 'chatThreads';
export const CHAT_MESSAGES_SUBCOLLECTION = 'messages';
export const OPEN_CHAT_MESSAGES_COLLECTION = 'openChatMessages';
export const CHAT_RATE_LIMITS_COLLECTION = 'chatRateLimits';

/** 本文の文字数上限（問い合わせ・オープン共通）。 */
export const MAX_CHAT_MESSAGE_LENGTH = 1000;
/** 表示名の文字数上限（お題投稿と同じ 20 文字）。 */
export const MAX_CHAT_NAME_LENGTH = 20;
/** スレッド一覧の取得上限（新しい順）。 */
export const CHAT_THREAD_LIST_LIMIT = 50;
/** 1スレッドで返す発言の上限（新しい順に取り、表示は古い順）。 */
export const CHAT_MESSAGE_LIST_LIMIT = 100;
/** オープンチャットで返す発言の上限（新しい順）。 */
export const OPEN_CHAT_LIST_LIMIT = 100;
/** 特設サイトの公開フィードで返すオープンチャット発言の上限（SNS 枠と同じ50件）。 */
export const MAX_PUBLIC_OPEN_CHAT_MESSAGES = 50;
/** オープンチャット発言に付けられる画像の最大枚数（SNS 投稿と同じ4枚）。 */
export const MAX_OPEN_CHAT_PHOTO_URLS = 4;
/** 投稿レート制限: 1分あたりの上限（スレッド・オープン合算）。 */
export const CHAT_POST_RATE_LIMIT_PER_MINUTE = 20;
/** AI が「返信待ち」として受け取るスレッドの上限。 */
export const AI_CHAT_THREAD_LIST_LIMIT = 20;

/** 相手ペアの種類。 */
export type ChatPairType =
  | 'member-organizer'
  | 'member-exhibitor'
  | 'exhibitor-organizer';

/** 発言者。'ai' は主催者の AI（AI編集キー経由の自動返信）。 */
export type ChatSender = 'member' | 'organizer' | 'exhibitor' | 'ai';

export interface ChatThread {
  id: string;
  pairType: ChatPairType;
  /** 客ペアのときの参拝者。exhibitor-organizer では null */
  memberId: string | null;
  /** 参拝者の表示名（任意入力の控え。表示用） */
  memberName: string;
  /** 出店者ペアのときの出店者 ID。member-organizer では null */
  exhibitorId: string | null;
  status: 'open' | 'closed';
  lastMessageText: string;
  lastSender: ChatSender | '';
  lastMessageAt: string;
  unreadForMember: number;
  unreadForOrganizer: number;
  unreadForExhibitor: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  sender: ChatSender;
  text: string;
  createdAt: string;
}

export interface OpenChatMessage {
  id: string;
  /** 'site' = サイト全体のルーム。それ以外は出店者 ID */
  roomId: string;
  memberId: string;
  name: string;
  text: string;
  /** 画像つき発言の画像 URL。文字だけの発言では空配列 */
  photoUrls: string[];
  hidden: boolean;
  createdAt: string;
}

/** サイト全体のオープンチャットのルーム ID。 */
export const SITE_OPEN_ROOM_ID = 'site';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function toIso(value: unknown): string {
  if (typeof value === 'string') return value;
  const ts = value as { toDate?: () => Date } | null;
  return ts && typeof ts.toDate === 'function'
    ? ts.toDate().toISOString()
    : '';
}

function parseCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

// ─── 検証（保存時） ───

/** 保存時検証: 発言本文。必須・上限あり。 */
export function normalizeChatMessageText(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('メッセージを入力してください');
  }
  const text = input.trim();
  if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
    throw new Error(`メッセージは${MAX_CHAT_MESSAGE_LENGTH}文字までです`);
  }
  return text;
}

/** 保存時検証: 表示名（任意）。空は空文字のまま（表示側が「参拝者さん」に倒す）。 */
export function normalizeChatName(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('表示名の形式が不正です');
  const name = input.trim();
  if (name.length > MAX_CHAT_NAME_LENGTH) {
    throw new Error(`表示名は${MAX_CHAT_NAME_LENGTH}文字までです`);
  }
  return name;
}

// ─── 読み取り（防御的変換） ───

const CHAT_PAIR_TYPES: readonly ChatPairType[] = [
  'member-organizer',
  'member-exhibitor',
  'exhibitor-organizer',
];
const CHAT_SENDERS: readonly ChatSender[] = [
  'member',
  'organizer',
  'exhibitor',
  'ai',
];

export function parseChatThread(
  id: string,
  data: Record<string, unknown> | null | undefined,
): ChatThread | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!CHAT_PAIR_TYPES.includes(record.pairType as ChatPairType)) return null;
  return {
    id,
    pairType: record.pairType as ChatPairType,
    memberId:
      typeof record.memberId === 'string' && record.memberId
        ? record.memberId
        : null,
    memberName:
      typeof record.memberName === 'string'
        ? record.memberName.slice(0, MAX_CHAT_NAME_LENGTH)
        : '',
    exhibitorId:
      typeof record.exhibitorId === 'string' && record.exhibitorId
        ? record.exhibitorId
        : null,
    status: record.status === 'closed' ? 'closed' : 'open',
    lastMessageText:
      typeof record.lastMessageText === 'string'
        ? record.lastMessageText.slice(0, MAX_CHAT_MESSAGE_LENGTH)
        : '',
    lastSender: CHAT_SENDERS.includes(record.lastSender as ChatSender)
      ? (record.lastSender as ChatSender)
      : '',
    lastMessageAt: toIso(record.lastMessageAt) || toIso(record.updatedAt),
    unreadForMember: parseCount(record.unreadForMember),
    unreadForOrganizer: parseCount(record.unreadForOrganizer),
    unreadForExhibitor: parseCount(record.unreadForExhibitor),
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
  };
}

export function parseChatMessage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): ChatMessage | null {
  const record = asRecord(data);
  if (!record) return null;
  if (!CHAT_SENDERS.includes(record.sender as ChatSender)) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH)
      : '';
  if (!text) return null;
  return {
    id,
    sender: record.sender as ChatSender,
    text,
    createdAt: toIso(record.createdAt),
  };
}

export function parseOpenChatMessage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): OpenChatMessage | null {
  const record = asRecord(data);
  if (!record) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH)
      : '';
  if (!text) return null;
  return {
    id,
    roomId: typeof record.roomId === 'string' && record.roomId ? record.roomId : '',
    memberId:
      typeof record.memberId === 'string' ? record.memberId : '',
    name:
      typeof record.name === 'string'
        ? record.name.slice(0, MAX_CHAT_NAME_LENGTH)
        : '',
    text,
    photoUrls: Array.isArray(record.photoUrls)
      ? record.photoUrls
          .filter((url): url is string => typeof url === 'string' && !!url)
          .slice(0, MAX_OPEN_CHAT_PHOTO_URLS)
      : [],
    hidden: record.hidden === true,
    createdAt: toIso(record.createdAt),
  };
}

// ─── レート制限（純粋関数） ───

export interface ChatRateState {
  /** 現在の1分ウィンドウの開始時刻（epoch ms）。0 = 未開始 */
  windowStartMs: number;
  count: number;
}

export function emptyChatRateState(): ChatRateState {
  return { windowStartMs: 0, count: 0 };
}

export function readChatRateState(
  data: Record<string, unknown> | null | undefined,
): ChatRateState {
  const record = asRecord(data);
  if (!record) return emptyChatRateState();
  return {
    windowStartMs:
      typeof record.windowStartMs === 'number' &&
      Number.isFinite(record.windowStartMs)
        ? record.windowStartMs
        : 0,
    count: parseCount(record.count),
  };
}

/**
 * 投稿可否の判定（純粋関数）。許可なら次の状態を、超過なら
 * retryAfterSeconds を返す。ウィンドウは固定1分。
 */
export function evaluateChatPostQuota(
  state: ChatRateState,
  nowMs: number,
  limit: number = CHAT_POST_RATE_LIMIT_PER_MINUTE,
): { allowed: true; next: ChatRateState } | { allowed: false; retryAfterSeconds: number } {
  const windowMs = 60_000;
  if (state.windowStartMs <= 0 || nowMs - state.windowStartMs >= windowMs) {
    return { allowed: true, next: { windowStartMs: nowMs, count: 1 } };
  }
  if (state.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((state.windowStartMs + windowMs - nowMs) / 1000),
      ),
    };
  }
  return {
    allowed: true,
    next: { windowStartMs: state.windowStartMs, count: state.count + 1 },
  };
}

// ─── 利用可否の判定（純粋関数） ───

/**
 * その出店者のページで客↔出店者チャットが使えるか。
 * - マスター＋shopMode が前提。free は全店、paid は出店者ごとの
 *   有効化フラグ（chatActive）が立った店だけ。
 */
export function shopChatAvailable(
  chat: SiteChatSettings,
  exhibitorChatActive: boolean,
): boolean {
  if (!chat.enabled) return false;
  if (chat.shopMode === 'free') return true;
  if (chat.shopMode === 'paid') return exhibitorChatActive;
  return false;
}

/** その出店者のオープンチャットが使えるか（客↔出店者と同じ出し方に連動）。 */
export function shopOpenChatAvailable(
  chat: SiteChatSettings,
  exhibitorChatActive: boolean,
): boolean {
  return chat.shopOpenEnabled && shopChatAvailable(chat, exhibitorChatActive);
}

// ─── 返信プッシュ通知 ───

/**
 * 問い合わせへの返信を参拝者へプッシュで知らせる。
 * 宛先は subscribers/{memberId} の fcmToken（言語は購読レコードの lang）。
 * ポータルで通知オフの端末には送らない。失敗しても返信自体は成立
 * させるため、例外は握って成否だけ返す（呼び出し側は無視してよい）。
 */
export async function notifyMemberOfChatReply(
  eventId: string,
  memberId: string,
  input: { title: string; body: string },
): Promise<boolean> {
  try {
    const snap = await db
      .collection('events')
      .doc(eventId)
      .collection('subscribers')
      .doc(memberId)
      .get();
    if (!snap.exists) return false;
    const token = snap.data()?.fcmToken;
    if (typeof token !== 'string' || !token) return false;
    const muted = await isPortalEventMuted(eventId, memberId).catch(
      () => false,
    );
    if (muted) return false;
    await messaging.send({
      token,
      notification: { title: input.title, body: input.body },
      data: { kind: 'chat-reply', eventId },
    });
    return true;
  } catch (error) {
    console.warn('[chat] 返信プッシュをスキップ:', error);
    return false;
  }
}
