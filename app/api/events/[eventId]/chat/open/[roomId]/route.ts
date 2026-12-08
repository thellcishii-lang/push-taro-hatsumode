// app/api/events/[eventId]/chat/open/[roomId]/route.ts
// オープンチャット（公開ルーム）: 取得（GET・認証なし）と投稿（POST）。
// roomId は 'site'（サイト全体）か出店者 ID（その店のルーム）。
// 投稿は登録済みの端末だけ。非表示の発言は GET に出さない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { getExhibitor } from '@/lib/event-coupon';
import type { SiteChatSettings } from '@/lib/event-site';
import {
  SITE_OPEN_ROOM_ID,
  normalizeChatMessageInput,
  normalizeChatName,
  shopOpenChatAvailable,
} from '@/lib/event-chat';
import {
  consumeChatPostQuota,
  getChatProfileIconUrl,
  getExhibitorChatActive,
  listOpenChatMessages,
  postOpenChatMessage,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

/** そのルームが今使えるか（設定＋出店者の有効化フラグ）。 */
async function roomAvailable(
  eventId: string,
  roomId: string,
  chat: SiteChatSettings,
): Promise<boolean> {
  if (!chat.enabled) return false;
  if (roomId === SITE_OPEN_ROOM_ID) return chat.openEnabled;
  const exhibitor = await getExhibitor(eventId, roomId);
  if (!exhibitor) return false;
  const active = await getExhibitorChatActive(eventId, roomId);
  return shopOpenChatAvailable(chat, active);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; roomId: string }> },
) {
  const { eventId, roomId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  const available = await roomAvailable(eventId, roomId, event.siteSettings.chat);
  if (!available) {
    return NextResponse.json(
      { error: 'このチャットは現在利用できません' },
      { status: 403 },
    );
  }
  // 自分の発言を判別するため、トークンがあれば任意で memberId を引く
  // （無くても・壊れていても公開取得としては続行する）。
  const optionalAuth = await memberIdFromRequest(request);
  const viewerMemberId = 'memberId' in optionalAuth ? optionalAuth.memberId : null;
  const exhibitor =
    roomId === SITE_OPEN_ROOM_ID ? null : await getExhibitor(eventId, roomId);
  const messages = await listOpenChatMessages(eventId, roomId);
  return NextResponse.json({
    roomId,
    exhibitorName: exhibitor?.name ?? null,
    messages: messages.map((message) => ({
      id: message.id,
      name: message.name,
      senderName: message.name,
      posterIconUrl: message.posterIconUrl,
      text: message.text,
      imageUrl: message.imageUrl,
      translations: message.translations,
      mine: viewerMemberId !== null && message.memberId === viewerMemberId,
      createdAt: message.createdAt,
    })),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; roomId: string }> },
) {
  const { eventId, roomId } = await params;
  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  if (event.status === 'ended' || event.finalizedAt) {
    return NextResponse.json(
      { error: 'イベントは終了しました' },
      { status: 403 },
    );
  }
  const available = await roomAvailable(eventId, roomId, event.siteSettings.chat);
  if (!available) {
    return NextResponse.json(
      { error: 'このチャットは現在利用できません' },
      { status: 403 },
    );
  }
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();
  if (!subscriberSnap.exists) {
    return NextResponse.json(
      { error: '参加登録が完了していません' },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  let input;
  let name: string;
  try {
    input = normalizeChatMessageInput(body);
    name = normalizeChatName(body.name);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  const quota = await consumeChatPostQuota(eventId, auth.memberId);
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: '投稿が続いています。少し待ってから送ってください。',
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      { status: 429 },
    );
  }

  // 投稿者のチャットアイコンはプロフィールから引き、発言に控える
  const posterIconUrl = await getChatProfileIconUrl(eventId, auth.memberId);
  const message = await postOpenChatMessage(eventId, {
    roomId,
    memberId: auth.memberId,
    name,
    text: input.text,
    imageUrl: input.imageUrl,
    posterIconUrl,
  });
  return NextResponse.json({
    message: {
      id: message.id,
      name: message.name,
      senderName: message.name,
      posterIconUrl: message.posterIconUrl,
      text: message.text,
      imageUrl: message.imageUrl,
      translations: message.translations,
      mine: true,
      createdAt: message.createdAt,
    },
  });
}
