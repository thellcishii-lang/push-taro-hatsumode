// lib/site-viewer.ts
// アプリ内特設サイトビューア（components/SiteViewer.tsx）が開く
// 特設サイトの URL を組み立てる。
// 特設サイトは本家（push-taro.com）が配信する。管理画面のサイト編集
// （app/event-admin/[eventId]/site/pages）と同じ向き先を使う。
// （PR #47 と同じ部品。マージ順で重なる場合はどちらか一方を残す。）

/** 特設サイト（本家配信）の URL。 */
export function specialSiteUrl(eventId: string): string {
  return `https://push-taro.com/hatsumode/site/${eventId}`;
}
