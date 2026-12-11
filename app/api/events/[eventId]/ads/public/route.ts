// app/api/events/[eventId]/ads/public/route.ts
// 公開用の広告一覧（広告ページ・広告主ページ向け）。認証なし。
// 掲載版（承認済み）があり、掲載可否（有料の間は入金確認、無料の
// 間は承認のみ）を通った広告だけを、承認が早い順に枠数まで返す。
// 広告が無効なイベントでは空配列（lib/event-ads.ts が判定）。
// 契約側の広告オプションが無効な間も空配列（オプションが広告枠の
// 前提。イベント側の adsEnabled だけでは広告は出ない）。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { isAdsOptionEnabledForEvent, listPublicAds } from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  if (!(await isAdsOptionEnabledForEvent(event))) {
    return NextResponse.json({ ads: [], adsApplicationEnabled: false });
  }
  const ads = await listPublicAds(eventId);
  return NextResponse.json({
    ads,
    // 広告主応募フォームを出すかどうか（本家のボタン表示制御用）。
    adsApplicationEnabled: event.adsApplicationEnabled,
  });
}
