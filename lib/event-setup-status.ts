// lib/event-setup-status.ts
// ガイド付きセットアップ用の「セットアップ状況」導出（純粋関数）。
//
// 主催者が AI を連携した直後、AI が「まず何からやるか」を判断できるよう、
// イベントの実データからセットアップ項目ごとの完了／未完了を導く。
// AI は未完了の項目を順に質問し、答えを既存の編集 API で書き込み、
// 画像はチャットで受け取って画像アップロード API 経由で置く。
// 項目の並びが、そのまま質問の順番になる。

import type { EventConfig } from './event';
import type { SiteBlock } from './event-site';

export type SetupItemStatus = 'done' | 'missing';

/** 項目の進め方。ai = AI が編集 API で書ける / console = 主催者の管理画面操作が要る / image = 画像の受け渡しが要る。 */
export type SetupItemVia = 'ai' | 'console' | 'image';

export interface SetupItem {
  key: string;
  label: string;
  status: SetupItemStatus;
  /** 必須項目かどうか。任意項目は未完了でも next の優先度が下がる。 */
  required: boolean;
  via: SetupItemVia;
  /** 現在の状態の短い説明（件数や設定値など）。 */
  detail: string;
  /** 未完了のときに何が必要か（AI が主催者に聞くこと・やること）。 */
  hint: string;
}

export interface SetupCounts {
  exhibitors: number;
  coupons: number;
  activeCoupons: number;
  scheduleEntries: number;
  publishedSitePages: number;
  pushDrafts: number;
  pushScheduled: number;
}

export interface SetupStatus {
  items: SetupItem[];
  /** 次に進めるべき項目（必須の未完了を優先）。全て完了なら null。 */
  next: SetupItem | null;
  progress: { done: number; total: number; requiredDone: number; requiredTotal: number };
  /** 主催者に見せる画面へのリンク（プレビュー・管理画面）。 */
  links: { visitor: string; console: string };
}

function hasText(blocks: SiteBlock[]): boolean {
  return blocks.some((block) => {
    if (block.type === 'text') return block.text.trim().length > 0;
    if (block.type === 'heading-text' || block.type === 'text-image') {
      return block.heading.trim().length > 0 || block.text.trim().length > 0;
    }
    return false;
  });
}

function validGachaPrizes(event: EventConfig): number {
  return event.gachaPrizes.filter(
    (prize) => prize.name.trim().length > 0 && prize.probability > 0,
  ).length;
}

/**
 * イベントの実データと件数から、セットアップ状況を導く。
 * origin は主催者に見せるリンク組み立て用（このアプリの公開オリジン）。
 */
export function deriveSetupStatus(
  event: EventConfig,
  counts: SetupCounts,
  origin: string,
): SetupStatus {
  const root = origin.replace(/\/+$/, '');
  const settings = event.siteSettings;

  const items: SetupItem[] = [
    {
      key: 'name',
      label: 'イベント名',
      status: event.name.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'console',
      detail:
        event.name.trim().length > 0
          ? `「${event.name}」${event.bandDisplayName ? `（表示名: ${event.bandDisplayName}）` : ''}`
          : '未設定',
      hint: 'イベント名を聞いてください。名前そのものの変更は管理画面で行います（参拝者トップの表示名 bandDisplayName はサイト設定で AI が変更できます）。',
    },
    {
      key: 'period',
      label: '開催期間',
      status: event.startDate.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'console',
      detail: event.endDateUndecided
        ? `${event.startDate} 〜 終了日未定`
        : `${event.startDate} 〜 ${event.endDate}`,
      hint: '開催期間（開始日と終了日）を聞いてください。期間の変更は AI では行えないため、管理画面のイベント設定で保存するよう案内してください。',
    },
    {
      key: 'venue',
      label: '会場・住所',
      status: settings.mapAddress.trim().length > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: settings.mapAddress.trim().length > 0 ? settings.mapAddress : '未設定',
      hint: '会場の住所を聞いて、サイト設定の mapAddress に入れてください（駐車場などの補足は mapNote）。',
    },
    {
      key: 'description',
      label: 'イベント説明',
      status: hasText(settings.topBlocks) ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: hasText(settings.topBlocks)
        ? `説明ブロック ${settings.topBlocks.length} 件`
        : '未設定',
      hint: 'どんな初詣かを聞いて、トップの説明ブロック（topBlocks）に見出しと本文で入れてください。文章は AI が整えて提案し、主催者の確認後に保存してください。',
    },
    {
      key: 'topImage',
      label: 'トップ画像',
      status: settings.topVisual.images.length > 0 ? 'done' : 'missing',
      required: true,
      via: 'image',
      detail:
        settings.topVisual.images.length > 0
          ? `${settings.topVisual.images.length} 枚（${settings.topVisual.mode === 'scrub' ? 'スクラブ' : '1枚'}）`
          : '未設定',
      hint: 'まず「トップ画像は1枚にしますか、スクロールで動くスクラブ（最大7枚）にしますか」と聞いてください。主催者に「トップに使う画像をこのチャットに送ってください」と頼み、受け取った画像を画像アップロード API でアップロードして、返った URL をサイト設定の topVisual（mode と images）に入れてください。置いたらプレビューのリンクを見せてください。',
    },
    {
      key: 'notices',
      label: 'お知らせ',
      status: settings.notices.length > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `${settings.notices.length} 件`,
      hint: '参拝者へのお知らせ（開催案内・注意事項など）があれば聞いて、お知らせ API で追加してください。',
    },
    {
      key: 'schedule',
      label: '行事予定',
      status: counts.scheduleEntries > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `${counts.scheduleEntries} 件`,
      hint: '当日の行事（神事・催しなど）の時刻と場所を聞いて、行事 API で登録してください。特設サイトのタイムテーブルにそのまま出ます。',
    },
    {
      key: 'exhibitors',
      label: '出店者の登録',
      status: counts.exhibitors > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: `${counts.exhibitors} 件`,
      hint: '出店するお店の名前とメールアドレスを聞いてください。登録は確認カードで主催者の明示的な承認を得てから行い、発行されたログイン情報はそのまま正確に伝えてください。お店の写真もチャットで受け取り、アップロードして imageUrl に置けます。',
    },
    {
      key: 'coupons',
      label: 'クーポン',
      status: counts.coupons > 0 ? 'done' : 'missing',
      required: true,
      via: 'ai',
      detail: `${counts.coupons} 件（公開中 ${counts.activeCoupons} 件）`,
      hint: '最初のお店のクーポン内容（タイトル・説明）を聞いてください。作成は内容を提示して確認を取ってから行います（作ったその場で公開されます）。クーポン画像もチャットで受け取り、アップロードして imageUrl に置けます。',
    },
    {
      key: 'omikujiGacha',
      label: 'おみくじ・ガチャ設定',
      status:
        event.omikujiEnabled || (event.gachaEnabled && validGachaPrizes(event) > 0)
          ? 'done'
          : 'missing',
      required: false,
      via: 'console',
      detail: `おみくじ ${event.omikujiEnabled ? 'オン' : 'オフ'}／ガチャ ${
        event.gachaEnabled ? `オン（有効な等位 ${validGachaPrizes(event)} 件）` : 'オフ'
      }`,
      hint: 'おみくじとガチャを使うか聞いてください。オン・オフとガチャの等位設定は管理画面で行います（ガチャは景品名と確率のある等位が無いと抽選になりません）。',
    },
    {
      key: 'ads',
      label: '広告設定',
      status: event.adsEnabled && event.adsPrice !== null ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail: event.adsEnabled
        ? `有効（枠数 ${event.adsSlots}、料金 ${event.adsPrice === null ? '未設定' : `${event.adsPrice} 円`}）`
        : '無効',
      hint: '広告枠を使うか聞いてください。有効化と料金・枠数の設定は管理画面の広告管理で行います（AI では変更できません）。広告主の画像もチャットで受け取り、アップロードして置けます。',
    },
    {
      key: 'site',
      label: '特設サイト設定',
      status: event.siteEnabled ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: event.siteEnabled
        ? `有効（公開中の説明ページ ${counts.publishedSitePages} 件）`
        : '無効',
      hint: '特設サイトが有効でない場合は、主催者に管理画面での有効化（契約側の手続き）を案内してください。有効なら、サイト名・説明ページ・色・お題の設定を AI が手伝えます。',
    },
    {
      key: 'siteName',
      label: 'サイト名（表示名）',
      status:
        event.bandDisplayName !== null && event.bandDisplayName.trim().length > 0
          ? 'done'
          : 'missing',
      required: false,
      via: 'ai',
      detail:
        event.bandDisplayName !== null && event.bandDisplayName.trim().length > 0
          ? event.bandDisplayName
          : '未設定（イベント名がそのまま出ます）',
      hint: 'サイト名の候補をイベント名からAIが提案し、主催者に選んでもらってください。決まったらサイト設定の bandDisplayName に入れてください。',
    },
    {
      key: 'sitePages',
      label: '説明ページ',
      status: counts.publishedSitePages > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `公開中 ${counts.publishedSitePages} 件`,
      hint: 'アクセス・見どころ・注意事項などの説明ページを、イベントの事実からAIが下書きして提案してください。ページの画像はチャットで受け取り、アップロードして topImageUrl / blocks の imageUrl に置いてください。保存したらプレビューを見せてください。',
    },
    {
      key: 'acceptance',
      label: '店舗・広告の受け入れ設定',
      status: event.adsApplicationEnabled ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail: `広告応募フォーム ${event.adsApplicationEnabled ? 'オン' : 'オフ'}／クーポン投稿方式 ${event.couponSettings.mode}`,
      hint: 'お店のクーポン投稿方式（そのまま公開／認証オン／課金）と、広告主の応募フォームのオン・オフを聞いてください。切り替えは管理画面で行います（応募フォームは広告管理画面）。AIは管理画面への直行リンクと、押すボタンを1手順ずつ案内してください。',
    },
    {
      key: 'customDomain',
      label: '独自ドメイン案内',
      status: settings.customDomain?.status === 'active' ? 'done' : 'missing',
      required: false,
      via: 'console',
      detail:
        settings.customDomain === null
          ? '未申請'
          : `${settings.customDomain.hostname}（${settings.customDomain.status}）`,
      hint: '独自ドメインを使うか聞いてください。使う場合はAIが候補を提示し、主催者が管理画面の独自ドメイン欄で「申し込み」を押して申請します（AIが勝手に申し込んではいけません）。直行リンクと押すボタンを案内してください。',
    },
    {
      key: 'pushDraft',
      label: 'プッシュ下書き',
      status: counts.pushDrafts + counts.pushScheduled > 0 ? 'done' : 'missing',
      required: false,
      via: 'ai',
      detail: `下書き ${counts.pushDrafts} 件／予約 ${counts.pushScheduled} 件`,
      hint: '最初の案内プッシュの文面を聞いて、下書きとして保存してください（予約・即時送信は文面と時刻を確認してから）。',
    },
  ];

  const requiredItems = items.filter((item) => item.required);
  const next =
    items.find((item) => item.required && item.status === 'missing') ??
    items.find((item) => item.status === 'missing') ??
    null;

  return {
    items,
    next,
    progress: {
      done: items.filter((item) => item.status === 'done').length,
      total: items.length,
      requiredDone: requiredItems.filter((item) => item.status === 'done').length,
      requiredTotal: requiredItems.length,
    },
    links: {
      visitor: `${root}/e/${encodeURIComponent(event.id)}`,
      console: `${root}/event-admin?edit=${encodeURIComponent(event.id)}`,
    },
  };
}
