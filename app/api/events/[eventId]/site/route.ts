// app/api/events/[eventId]/site/route.ts
// 特設サイト（本家 push-taro.com）向けの公開データ。認証なしで返すが、
// 返すのは表示に必要な項目だけ（所有者uidなどは出さない）。
// 特設サイトが無効（siteEnabled がオフ）のイベントでは 404 に倒し、
// 本家側は「準備中」表示になる。
// フェーズ（開催前／開催中／終了後）はここで算出して渡す:
// 終了後は本家が説明・告知・地図だけの構成に切り替える。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { jstDateString } from '@/lib/event';
import { sitePhaseFor, siteChatVisible } from '@/lib/event-site';
import { listSitePages } from '@/lib/event-site-pages';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event || !event.siteEnabled) {
    return NextResponse.json(
      { error: '特設サイトが見つかりません' },
      { status: 404 },
    );
  }
  const pages = await listSitePages(eventId, { publishedOnly: true });
  const settings = event.siteSettings;
  return NextResponse.json({
    event: {
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      status: event.status,
      defaultLocale: event.defaultLocale,
    },
    phase: sitePhaseFor(event, jstDateString(new Date())),
    site: {
      themeColor: settings.themeColor,
      topVisual: settings.topVisual,
      topBlocks: settings.topBlocks,
      mapAddress: settings.mapAddress,
      mapNote: settings.mapNote,
      notices: settings.notices,
      timetable: settings.timetable,
      theme: settings.theme,
    },
    // チャットの出し方（マスター・表示・機能オンオフ）。
    // 本家は visible の間だけ特設サイトにチャットの入口を出す。
    // 会話の取得・投稿はアプリ側の /api/events/{eventId}/chat 配下
    // （端末認証の Bearer トークン必須。契約の詳細は PR 本文と
    // lib/event-chat.ts の冒頭コメントを参照）。
    chat: {
      visible: siteChatVisible(settings.chat),
      enabled: settings.chat.enabled,
      displaySite: settings.chat.displaySite,
      inquiryEnabled: settings.chat.inquiryEnabled,
      openEnabled: settings.chat.openEnabled,
      shopMode: settings.chat.shopMode,
      shopOpenEnabled: settings.chat.shopOpenEnabled,
      organizerShopEnabled: settings.chat.organizerShopEnabled,
    },
    // 法務情報（利用規約・プライバシーポリシー・FAQ・特商法）。
    // null の項目は未編集で、本家側が既定文面に倒して表示する。
    siteLegal: settings.legal,
    // SEO 設定（タイトル・ディスクリプション・キーワード）。
    // 保存値をそのまま渡し、null の項目は本家側が自動生成に倒す。
    siteSeo: settings.seo,
    pages: pages.map((page) => ({ id: page.id, title: page.title })),
  });
}
