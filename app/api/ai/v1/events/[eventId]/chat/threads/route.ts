// app/api/ai/v1/events/[eventId]/chat/threads/route.ts
// AI自動返信: 返信待ちの問い合わせスレッド一覧（主催者の AI 用）。
// AI はこの一覧を定期的に見て、サイトの情報（FAQ・お知らせ・
// 出店者情報）で答えられるものにだけ返信する。答えられないものは
// 返信せずに残し、主催者が管理画面で対応する（エスカレーション）。
// あわせて、回答の材料（FAQ の実効値・お知らせ・チャット設定）を返す。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { AI_CHAT_THREAD_LIST_LIMIT } from '@/lib/event-chat';
import {
  listChatMessages,
  listThreadsAwaitingAiReply,
} from '@/lib/event-chat-store';
import { DEFAULT_FAQ_ITEMS } from '@/lib/event-site';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;
  const chat = event.siteSettings.chat;

  const threads = await listThreadsAwaitingAiReply(
    eventId,
    AI_CHAT_THREAD_LIST_LIMIT,
  );
  const withMessages = await Promise.all(
    threads.map(async (thread) => ({
      threadId: thread.id,
      memberName: thread.memberName,
      lastMessageAt: thread.lastMessageAt,
      messages: await listChatMessages(eventId, thread.id, 20),
    })),
  );

  return NextResponse.json({
    aiAutoReplyEnabled: chat.aiAutoReply,
    inquiryEnabled: chat.enabled && chat.inquiryEnabled,
    threads: withMessages,
    context: {
      // FAQ は未編集なら既定の組が効く（本家表示と同じ実効値）
      faq: event.siteSettings.legal.faqItems ?? DEFAULT_FAQ_ITEMS,
      notices: event.siteSettings.notices,
      event: {
        name: event.name,
        startDate: event.startDate,
        endDate: event.endDate,
      },
    },
    summary: `返信待ちの問い合わせは${threads.length}件です`,
  });
}
