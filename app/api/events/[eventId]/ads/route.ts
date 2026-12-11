// app/api/events/[eventId]/ads/route.ts
// 管理画面（広告管理）用: 広告を持つ出店者の一覧。イベント所有者だけ。
// 申請中の出店者が先に並ぶ（lib/event-ads.ts の listAdsForAdmin）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import {
  isAdsOptionEnabledForEvent,
  listAdsForAdmin,
  listAdvertisersForAdmin,
} from '@/lib/event-ads';
import { listAdsApplications } from '@/lib/ads-applications';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const [ads, advertisers, applications] = await Promise.all([
    listAdsForAdmin(eventId),
    listAdvertisersForAdmin(eventId),
    listAdsApplications(eventId),
  ]);
  return NextResponse.json({
    ads,
    // 広告主一覧（広告未申請の広告主も含む）と申し込み一覧。
    advertisers,
    applications,
    // 特設サイトに応募フォームを出すかどうか。
    adsApplicationEnabled: guard.event.adsApplicationEnabled,
    // 広告の設定も一緒に返す（管理画面の案内表示用）
    adsEnabled: guard.event.adsEnabled,
    adsSlots: guard.event.adsSlots,
    adsPrice: guard.event.adsPrice,
    // 契約側の広告オプションの状態。無効な間は管理画面に
    // 「広告オプションが必要です」を出す（広告枠自体が効かない）。
    adsOptionEnabled: await isAdsOptionEnabledForEvent(guard.event),
  });
}
