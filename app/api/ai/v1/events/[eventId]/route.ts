// app/api/ai/v1/events/[eventId]/route.ts
// AI編集: イベントの現状まとめ（読み取り専用）。
// AI が編集を始める前に、イベントの状態・サイト設定・各コンテンツの
// 件数と、出店者（クーポン作成時に exhibitorId が要る）の一覧を
// 1回で把握するための入口。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors, listCoupons } from '@/lib/event-coupon';
import { listScheduleEntries } from '@/lib/event-schedule';
import { listSitePages } from '@/lib/event-site-pages';
import { listCampaigns } from '@/lib/event-push';
import { listThreadsAwaitingAiReply } from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const event = guard.event;

  const [exhibitors, coupons, pages, scheduleEntries, campaigns, chatAwaiting] =
    await Promise.all([
      listExhibitors(eventId),
      listCoupons(eventId),
      listSitePages(eventId),
      listScheduleEntries(eventId),
      listCampaigns(eventId),
      listThreadsAwaitingAiReply(eventId, 100),
    ]);

  return NextResponse.json({
    event: {
      id: event.id,
      name: event.name,
      // 参拝者トップの表示名（未設定は null。その場合は帯にイベント名が出る）
      bandDisplayName: event.bandDisplayName,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
      endDateUndecided: event.endDateUndecided,
      defaultLocale: event.defaultLocale,
      couponCap: event.couponCap,
    },
    siteEnabled: event.siteEnabled,
    siteSettings: event.siteSettings,
    counts: {
      exhibitors: exhibitors.length,
      coupons: coupons.length,
      sitePages: pages.length,
      scheduleEntries: scheduleEntries.length,
      notices: event.siteSettings.notices.length,
      timetable: event.siteSettings.timetable.length,
      pushScheduled: campaigns.filter((c) => c.status === 'scheduled').length,
      pushDrafts: campaigns.filter((c) => c.status === 'draft').length,
      pushSent: campaigns.filter((c) => c.status === 'sent').length,
      chatAwaitingReply: chatAwaiting.length,
    },
    exhibitors: exhibitors.map((exhibitor) => ({
      id: exhibitor.id,
      name: exhibitor.name,
      kind: exhibitor.kind,
    })),
  });
}
