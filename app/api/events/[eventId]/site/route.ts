// app/api/events/[eventId]/site/route.ts
// 特設サイト（本家 push-taro.com）向けの公開データ。認証なしで返すが、
// 返すのは表示に必要な項目だけ（所有者uidなどは出さない）。
// 特設サイトが無効（siteEnabled がオフ）のイベントでは 404 に倒し、
// 本家側は「準備中」表示になる。
// フェーズ（開催前／開催中／終了後）はここで算出して渡す:
// 終了後は本家が説明・告知・地図だけの構成に切り替える。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getEvent } from '@/lib/event-store';
import { jstDateString } from '@/lib/event';
import { sitePhaseFor, siteChatVisible } from '@/lib/event-site';
import { listSitePages, listThemePosts } from '@/lib/event-site-pages';
import { listPublicSocialPosts } from '@/lib/event-social';
import {
  MAX_PUBLIC_OPEN_CHAT_MESSAGES,
  SITE_OPEN_ROOM_ID,
} from '@/lib/event-chat';
import { listOpenChatMessages } from '@/lib/event-chat-store';
import { listExhibitors } from '@/lib/event-coupon';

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
  // お題枠・SNS 枠（トップの2ボックス表示用）。
  // お題は「現在の単一のお題」モデル（siteSettings.theme）で、投稿
  // （themePosts）はお題の識別子を持たないため、グループは現在の
  // お題1件だけになる（過去のお題の履歴はデータに無い）。
  const themePosts = settings.theme.enabled
    ? await listThemePosts(eventId)
    : [];
  const publicSocialPosts = settings.snsPostEnabled
    ? await listPublicSocialPosts(db, eventId)
    : [];
  // オープンチャット枠（トップでお題と並べる表示用）。
  // サイト全体ルーム（'site'）の発言だけを出す。出店者ルームの
  // 発言はここには混ぜない。
  // 有効判定はアプリ側ルームの利用可否（マスター＋オープンチャット）
  // に、特設サイトの表示トグル（displaySite）を重ねたもの:
  // サイトに出さない設定なら発言そのものを公開データに載せない。
  const chat = settings.chat;
  const openChatEnabled =
    chat.enabled && chat.displaySite && chat.openEnabled;
  const openChatMessages = openChatEnabled
    ? await listOpenChatMessages(eventId, SITE_OPEN_ROOM_ID, {
        limit: MAX_PUBLIC_OPEN_CHAT_MESSAGES,
      })
    : [];
  // 出店者一覧（トップの出店者セクションと出店者一覧ページ用）。
  // 出すのは出店（kind 'shop'）だけ。広告主（'advertiser'）は広告の
  // 導線が別にあるため混ぜない。掲載停止中（billingSuspended）の
  // お店は、参拝者カタログやお店ページ（どちらも出さない／404）と
  // 揃えて出さない。並びは listExhibitors の返す順（既存の出店者
  // 一覧の慣例どおり）。項目は表示に必要な公開項目だけ
  // （メールアドレスやアクセスコードの有無などは出さない）。
  const exhibitors = (await listExhibitors(eventId))
    .filter((exhibitor) => exhibitor.kind === 'shop' && !exhibitor.billingSuspended)
    .map((exhibitor) => ({
      id: exhibitor.id,
      name: exhibitor.name,
      imageUrl: exhibitor.imageUrl,
      chatComment: exhibitor.chatComment,
    }));
  return NextResponse.json({
    event: {
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      status: event.status,
      defaultLocale: event.defaultLocale,
    },
    phase: sitePhaseFor(event, jstDateString(new Date())),
    // 広告主応募フォームを出すかどうか。本家は true の間だけ
    // 「広告掲載について」ボタンを出し、申し込みは
    // POST /api/events/{eventId}/ads-applications へ送る。
    adsApplicationEnabled: event.adsApplicationEnabled,
    site: {
      themeColor: settings.themeColor,
      // エリア別の色（ベースカラーのみ）。null のキー・全体が null の
      // ときは既定の見た目で、本家側が文字色やボタンの濃淡を
      // ベースカラーから調和するよう計算する。
      colors: settings.colors,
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
    // お題枠・SNS 枠の表示データ（トップで2ボックス並べる表示用）。
    // 契約の詳細は PR 本文と lib/event-social.ts の
    // selectPublicSocialPosts のコメントを参照。
    // - themeEnabled / snsEnabled: 枠を出すかどうかのフラグ。
    //   片方だけ有効なら本家側はその枠を全幅で出す。
    // - themes: お題グループの配列。データモデルが「現在の単一の
    //   お題」のため、要素は id='current' の1件だけ（お題が無効なら
    //   空配列）。posts は非表示を除いた新しい順・最大50件で、
    //   形は /site/theme の GET と同じ { id, name, text, createdAt }。
    // - snsPosts: SNS 枠に出す主催者作成の投稿（新しい順・最大50件）。
    //   可視ルールは selectPublicSocialPosts 参照（手動投稿のみ、
    //   見送りは出さない）。snsPostEnabled が無効なら空配列。
    //   postedUrl は投稿済みのときだけ入り、未投稿は null。
    social: {
      themeEnabled: settings.theme.enabled,
      snsEnabled: settings.snsPostEnabled,
      themes: settings.theme.enabled
        ? [
            {
              id: 'current',
              title: settings.theme.title,
              posts: themePosts.map((post) => ({
                id: post.id,
                name: post.name,
                text: post.text,
                createdAt: post.createdAt,
              })),
            },
          ]
        : [],
      snsPosts: publicSocialPosts.map((post) => ({
        id: post.id,
        text: post.text,
        photoUrls: post.photoUrls,
        createdAt: post.createdAt,
        postedUrl: post.postedUrl,
      })),
    },
    // オープンチャット枠の表示データ（トップでお題と並べる表示用）。
    // SNS 投稿はこの枠から外れ、別欄で出す前提（2026-12-05 の
    // レイアウト変更）。契約の詳細は PR 本文を参照。
    // - enabled: サイト全体のオープンチャットをサイトに出せるか
    //   （チャットのマスター＋特設サイト表示＋オープンチャット機能）。
    // - messages: サイト全体ルームの発言（非表示を除く・新しい順・
    //   最大50件）。{ id, name, text, photoUrls, createdAt } で、
    //   name は投稿時の表示名（空なら本家側が「参拝者さん」に倒す）。
    //   発言の画像はアプリ側では imageUrl（単一）で持つため、
    //   公開契約の photoUrls（配列）にはその1枚を詰める。画像の
    //   無い発言は空配列。
    //   memberId など身元に繋がる項目は出さない。
    //   enabled が false のときは空配列で、発言は取得もしない。
    openChat: {
      enabled: openChatEnabled,
      messages: openChatMessages.map((message) => ({
        id: message.id,
        name: message.name,
        // 投稿者のチャットアイコン（公開表示用に本人が設定した画像）
        posterIconUrl: message.posterIconUrl,
        text: message.text,
        // 投稿時に保存された言語別翻訳（本家側が閲覧者の言語で出すため）
        translations: message.translations,
        photoUrls: message.imageUrl ? [message.imageUrl] : [],
        createdAt: message.createdAt,
      })),
    },
    // 主催者ページ（特設サイト左カラム「主催者」）の表示データ。
    // name / profile / contact はサイト設定の主催者項目、
    // comment / iconUrl はチャット設定の主催者のひとこと・アイコン
    // （編集場所は管理画面のチャット設定）。未設定は空文字 / null で、
    // 本家側がイベント名などに倒す。
    organizer: {
      name: settings.organizerName,
      profile: settings.organizerProfile,
      contact: settings.organizerContact,
      comment: settings.chat.organizerComment,
      iconUrl: settings.chat.organizerIconUrl,
    },
    // 法務情報（利用規約・プライバシーポリシー・FAQ・特商法）。
    // null の項目は未編集で、本家側が既定文面に倒して表示する。
    siteLegal: settings.legal,
    // SEO 設定（タイトル・ディスクリプション・キーワード）。
    // 保存値をそのまま渡し、null の項目は本家側が自動生成に倒す。
    siteSeo: settings.seo,
    pages: pages.map((page) => ({ id: page.id, title: page.title })),
    // 出店者一覧（{ id, name, imageUrl, chatComment }）。
    // 本家はトップの出店者セクションと出店者一覧ページに使う。
    exhibitors,
  });
}
