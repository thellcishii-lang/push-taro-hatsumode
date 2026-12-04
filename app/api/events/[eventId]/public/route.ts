// app/api/events/[eventId]/public/route.ts
// 参拝者向けの公開情報。登録前の参拝者が見るため認証なしで返すが、
//返すのは表示に必要な最小項目だけ（所有者uidなどは出さない）。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 });
  }
  return NextResponse.json({
    event: {
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      status: event.status,
      resetMode: event.resetMode,
      defaultLocale: event.defaultLocale,
      // 入場用QRの取り込みが有効かどうか（参拝者画面の表示制御に使う）
      admissionQrEnabled: event.admissionQrEnabled,
      // おみくじ・ガチャを使うかどうか（参拝者画面の表示制御に使う）
      omikujiEnabled: event.omikujiEnabled,
      gachaEnabled: event.gachaEnabled,
      // 主催者リンク（最大3件、タイトル付きで参拝者画面に表示する）
      links: event.links,
      // 特設サイトのお題（参加者投稿）。特設サイトが有効なイベント
      // でのみ返し、参拝者画面は enabled の間だけ投稿欄を出す。
      // 投稿の取得・送信は /api/events/[eventId]/site/theme 側で行う。
      siteTheme: event.siteEnabled
        ? {
            enabled: event.siteSettings.theme.enabled,
            title: event.siteSettings.theme.title,
          }
        : null,
      // 法務情報（利用規約・プライバシーポリシー・FAQ・特商法）。
      // null の項目は未編集で、表示側が既定文面に倒す。
      siteLegal: event.siteSettings.legal,
      // SEO 設定（タイトル・ディスクリプション・キーワード）。
      // 保存値をそのまま渡し、null の項目は表示側が自動生成に倒す。
      siteSeo: event.siteSettings.seo,
    },
  });
}
