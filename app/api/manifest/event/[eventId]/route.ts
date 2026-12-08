// app/api/manifest/event/[eventId]/route.ts
/**
 * 参拝者ページ専用の Web App Manifest。
 *
 * iPhone で「ホーム画面に追加」したときに Safari のブックマークでは
 * なく Web アプリ（スタンドアローン）として開かれるために必要。
 * start_url / scope をそのイベントの参拝者ページに絞り、名前には
 * イベント名を使う（複数のイベントを追加しても見分けられる）。
 * アイコンもイベントごとに差し替えられる: 主催者が設定した画像
 * （event.appIconUrl）があればそれを指し、無ければ全イベント共通の
 * 既定アイコンになる。
 * イベントが取れない場合は汎用名で返す（追加自体はできるようにする）。
 *
 * 本体の組み立ては lib/event-manifest.ts（出店者・主催者向けの
 * manifest と共通）。ここは参拝者向けの出し分けだけを持つ。
 */

import { eventManifestResponse } from '@/lib/event-manifest';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  return eventManifestResponse(eventId, 'visitor');
}
