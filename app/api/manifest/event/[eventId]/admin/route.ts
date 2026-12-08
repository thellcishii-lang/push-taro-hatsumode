// app/api/manifest/event/[eventId]/admin/route.ts
/**
 * 主催者コンソール（管理画面）専用の Web App Manifest。
 *
 * 主催者が管理画面をホーム画面に追加したときに、そのイベントの
 * アイコン（主催者が設定した event.appIconUrl、未設定なら既定
 * アイコン）で追加されるようにする。start_url / scope はその
 * イベントの管理画面トップに絞る。本体の組み立ては
 * lib/event-manifest.ts（参拝者・出店者向けと共通）。
 */

import { eventManifestResponse } from '@/lib/event-manifest';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  return eventManifestResponse(eventId, 'admin');
}
