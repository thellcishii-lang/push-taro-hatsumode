// app/api/events/[eventId]/chat/route.ts
// 参拝者向けチャットのサマリー（認証必須）。
// 参拝者アプリのチャットボタン／チャット画面が最初に読む:
// - チャットの出し方（マスター・表示・機能オンオフ）
// - 自分の問い合わせスレッド（未読数つき）
// - 出店者ごとのチャット可否（有料モードの有効化フラグを反映）
// 特設サイト（本家）向けの契約は lib/event-chat.ts と
// /api/events/[eventId]/site の chat 項目を参照。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { listExhibitors } from '@/lib/event-coupon';
import { appChatVisible } from '@/lib/event-site';
import {
  SITE_OPEN_ROOM_ID,
  shopChatAvailable,
  shopOpenChatAvailable,
} from '@/lib/event-chat';
import {
  getExhibitorChatActive,
  listThreadsForMember,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  const chat = event.siteSettings.chat;

  const [threads, exhibitors] = await Promise.all([
    listThreadsForMember(eventId, auth.memberId),
    listExhibitors(eventId),
  ]);

  const shops = await Promise.all(
    exhibitors
      .filter((exhibitor) => exhibitor.kind === 'shop')
      .map(async (exhibitor) => {
        const active =
          chat.shopMode === 'paid'
            ? await getExhibitorChatActive(eventId, exhibitor.id)
            : false;
        return {
          exhibitorId: exhibitor.id,
          name: exhibitor.name,
          inquiryAvailable: shopChatAvailable(chat, active),
          openAvailable: shopOpenChatAvailable(chat, active),
        };
      }),
  );

  const exhibitorNames = new Map(exhibitors.map((e) => [e.id, e.name]));
  const threadViews = threads.map((thread) => ({
    id: thread.id,
    pairType: thread.pairType,
    exhibitorId: thread.exhibitorId,
    exhibitorName: thread.exhibitorId
      ? (exhibitorNames.get(thread.exhibitorId) ?? '')
      : null,
    status: thread.status,
    lastMessageText: thread.lastMessageText,
    lastSender: thread.lastSender,
    lastMessageAt: thread.lastMessageAt,
    unread: thread.unreadForMember,
  }));

  // 登録済みかどうか（投稿可否の目安として画面側が使う）
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();

  return NextResponse.json({
    chat: {
      enabled: chat.enabled,
      inquiryEnabled: chat.inquiryEnabled,
      openEnabled: chat.openEnabled,
      shopMode: chat.shopMode,
      shopOpenEnabled: chat.shopOpenEnabled,
    },
    visible: appChatVisible(chat),
    registered: subscriberSnap.exists,
    threads: threadViews,
    totalUnread: threadViews.reduce((sum, t) => sum + t.unread, 0),
    shops,
    siteRoom: {
      roomId: SITE_OPEN_ROOM_ID,
      available: chat.enabled && chat.openEnabled,
    },
  });
}
