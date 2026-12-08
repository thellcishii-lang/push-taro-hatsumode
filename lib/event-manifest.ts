// lib/event-manifest.ts
// イベントに関わる入り口（参拝者／出店者／主催者）ごとの Web App
// Manifest を組み立てる共通処理。
//
// 入り口ごとに start_url / scope / 名前は違うが、アイコンは3つとも
// 同じ規則: 主催者が設定した画像（event.appIconUrl）があればそれを
// 指し、無ければ全イベント共通の既定アイコンになる。これで、どの
// 入り口からホーム画面に追加しても、そのイベントのアイコンで揃う。
// イベントが取れない場合は汎用名で返す（追加自体はできるようにする）。
import { NextResponse } from 'next/server';
import { getEvent } from './event-store';

/** manifest の出し分け（入り口）。 */
export type EventManifestVariant = 'visitor' | 'exhibitor' | 'admin';

/** 入り口ごとの開始ページ（start_url / scope / id に使う）。 */
function startPathFor(variant: EventManifestVariant, eventId: string): string {
  switch (variant) {
    case 'exhibitor':
      return `/e/${eventId}/redeem`;
    case 'admin':
      return `/event-admin/${eventId}`;
    case 'visitor':
    default:
      return `/e/${eventId}`;
  }
}

function manifestName(variant: EventManifestVariant, eventName: string): string {
  switch (variant) {
    case 'exhibitor':
      return eventName ? `${eventName}｜出店者画面` : '出店者画面';
    case 'admin':
      return eventName ? `${eventName}｜管理画面` : '管理画面';
    case 'visitor':
    default:
      return eventName ? `${eventName}｜Push-taro 初詣` : 'Push-taro 初詣';
  }
}

function manifestShortName(
  variant: EventManifestVariant,
  eventName: string,
): string {
  if (eventName) return eventName;
  switch (variant) {
    case 'exhibitor':
      return '出店者';
    case 'admin':
      return '管理画面';
    case 'visitor':
    default:
      return 'EVENT';
  }
}

/** イベントの manifest 本体を組み立てる（純粋関数に近い形・テスト対象）。 */
export async function buildEventManifest(
  eventId: string,
  variant: EventManifestVariant,
) {
  let eventName = '';
  let appIconUrl: string | null = null;
  try {
    const event = await getEvent(eventId);
    if (event) {
      eventName = event.name;
      appIconUrl = event.appIconUrl;
    }
  } catch {
    // 名前・アイコンが取れなくても manifest 自体は返す
  }

  const pagePath = startPathFor(variant, eventId);
  return {
    name: manifestName(variant, eventName),
    short_name: manifestShortName(variant, eventName),
    id: pagePath,
    start_url: pagePath,
    scope: pagePath,
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#B3352B',
    // 主催者がアイコンを設定したイベントはその画像を指す（ポータルの
    // manifest と同じ形）。未設定なら全イベント共通の既定アイコン。
    icons: appIconUrl
      ? [{ src: appIconUrl, sizes: '512x512', purpose: 'any' }]
      : [
          { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
  };
}

/** manifest を JSON レスポンスとして返す（各入り口の route が使う）。 */
export async function eventManifestResponse(
  eventId: string,
  variant: EventManifestVariant,
) {
  const manifest = await buildEventManifest(eventId, variant);
  return NextResponse.json(manifest, {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
