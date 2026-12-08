// app/api/manifest/event/[eventId]/exhibitor/route.ts
/**
 * 出店者画面（消込画面）専用の Web App Manifest。
 *
 * お店が消込画面をホーム画面に追加したときに、そのイベントの
 * アイコン（主催者が設定した event.appIconUrl、未設定なら既定
 * アイコン）で追加されるようにする。start_url / scope は消込画面
 * に絞る。本体の組み立ては lib/event-manifest.ts（参拝者・主催者
 * 向けと共通）。
 */

import { eventManifestResponse } from '@/lib/event-manifest';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  return eventManifestResponse(eventId, 'exhibitor');
}
