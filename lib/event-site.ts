// lib/event-site.ts
// Push-taro 初詣 の特設サイト（本家 push-taro.com 上の公開ページ）のモデル。
//
// 特設サイトはスタンプラリーのポータル／アプリ分離と同じ考え方:
// - サイトの表示内容と編集はイベントに紐づき、公開は本家側が
//   アプリの公開 API を読んで描く（データ元は1つ）。
// - サイト自体はイベント終了後も「神社・お寺のページ」として残る。
//   終了後は説明・告知・地図だけが残り、登録・クーポン・お題・広告は消える。
//
// 保存先:
// - 有効フラグ siteEnabled と表示設定一式 siteSettings はイベント
//   ドキュメント（events/{eventId}）のトップレベル項目に持つ
//   （読み書きは lib/event-store.ts）。
// - 説明ページは events/{eventId}/sitePages/{pageId}（lib/event-site-pages.ts）。
// - お題の投稿は events/{eventId}/themePosts/{postId}（同上）。
//
// ここは純粋な検証・正規化のみ。検証方針は lib/event-site.ts
// （スタンプラリー）と揃える: 保存時は厳密に検証して例外を投げ、
// 読み取り時は寛容に既定値へ倒す（導入前に作られたイベントには
// 項目自体が無いため）。

import { isValidHostname, normalizeHostname } from './custom-domain';

/** 特設サイトの開催フェーズ。公開 API が算出して本家に渡す。 */
export type SitePhase =
  /** 開催前（登録を集める期間。トップは開催中と同じ構成） */
  | 'before'
  /** 開催中 */
  | 'active'
  /** 終了後（説明・告知・地図だけが残る） */
  | 'ended';

/**
 * 説明ブロック（説明ページとトップの説明エリアで共用）。
 * ページの題名が唯一の h1 で、ブロックの見出しは h2 / h3 から選ぶ。
 */
export type SiteBlock =
  /** 本文だけのブロック（リード文など） */
  | { type: 'text'; text: string }
  /** 見出し＋本文 */
  | { type: 'heading-text'; level: 2 | 3; heading: string; text: string }
  /** 画像1枚 */
  | { type: 'image'; imageUrl: string }
  /** 見出し＋本文＋画像の横並び（画像の左右を選べる） */
  | {
      type: 'text-image';
      level: 2 | 3;
      heading: string;
      text: string;
      imageUrl: string;
      imageSide: 'left' | 'right';
    }
  /** 画像3枚の横並び */
  | { type: 'images-row'; imageUrls: string[] }
  /**
   * リンクボタン（幅いっぱいのボタンとして表示）。
   * リンク先は説明ページ（pageId）か外部 URL（url）のどちらか一方。
   */
  | { type: 'link'; label: string; pageId?: string; url?: string };

/** 告知1件（日付＋本文）。プッシュとは別に、サイトに残るお知らせ。 */
export interface SiteNotice {
  /** 'YYYY-MM-DD' */
  date: string;
  text: string;
}

/**
 * タイムテーブル1件（当日の予定）。時刻＋予定名＋任意の補足。
 * 並びは保存順で持ち、表示側（本家）が時刻順に並べ替える。
 * 1件も設定が無ければ、サイトには何も出ない（機能オフと同じ）。
 */
export interface SiteTimetableEntry {
  /** 'HH:MM'（24時間表記） */
  time: string;
  title: string;
  /** 補足（任意。無ければ項目自体を持たない） */
  note?: string;
}

/** トップ画像の出し方。スクラブは最大7枚のスクロール連動シーケンス。 */
export interface SiteTopVisual {
  mode: 'single' | 'scrub';
  images: string[];
}

/** お題（参加者投稿）の設定。投稿はアプリが使える期間中だけできる。 */
export interface SiteThemeSettings {
  enabled: boolean;
  title: string;
}

/** SNS投稿キューの確認フィルターの上限数（町おこし・スタンプラリーと共通の決め）。 */
export const MAX_SNS_FILTERS = 10;
/** 確認フィルター1件の文字数上限。 */
export const MAX_SNS_FILTER_LENGTH = 60;
/**
 * SNS投稿キューの確認フィルターの既定値（3件）。
 * 主催者が設定を保存していない間はこの3件が効く。保存時に空の配列を
 * 明示した場合は「フィルターなし」として扱い、既定値には戻さない。
 */
export const DEFAULT_SNS_FILTERS: readonly string[] = [
  '悪口・批判的な内容が含まれているもの',
  '個人情報（名前・電話番号・住所など）が含まれていそうなもの',
  '人物が写った写真が付いているもの',
];

/** FAQ1件（質問＋回答）。特設サイトのトップ最下部に並ぶ。 */
export interface SiteFaqItem {
  q: string;
  a: string;
}

/**
 * 特定商取引法に基づく表記の項目（主催者名義）。
 * 主催者が店舗課金・協賛金などで販売者になるため、表記は主催者
 * 自身の情報で出す。電話番号だけは必須（未入力では保存できない）。
 */
export interface SiteTokusho {
  /** 事業者名（主催者名） */
  businessName: string;
  /** 運営責任者 */
  representativeName: string;
  /** 所在地 */
  address: string;
  /** 電話番号（必須） */
  phone: string;
  /** メールアドレス */
  email: string;
  /** 追記（販売価格・支払方法など。無ければ項目自体を持たない） */
  additionalNote: string | null;
}

/**
 * 特設サイトの法務情報（利用規約・プライバシーポリシー・FAQ・特商法）。
 * 各項目は null = 未編集で、本家側が既定文面（デフォルト）に倒して表示
 * する。主催者が管理画面で書き換えた項目だけが文字列・配列・
 * オブジェクトとして残る。
 */
export interface SiteLegal {
  termsText: string | null;
  privacyText: string | null;
  faqItems: SiteFaqItem[] | null;
  tokusho: SiteTokusho | null;
}

/**
 * 特設サイトの SEO 設定（タイトル・ディスクリプション・キーワード）。
 * 各項目は null = 未編集で、本家側が自動生成の文面に倒して表示する。
 * 自動生成の既定値は defaultSiteSeo がイベントの実データから組み立てる。
 */
export interface SiteSeo {
  title: string | null;
  description: string | null;
  keywords: string | null;
}

/**
 * 特設サイトのエリア別の色（ベースカラーのみ、#RRGGBB）。
 * 色はエリアごとに1つのベースカラーだけを持ち、文字色やボタンの
 * 濃淡は本家側がベースカラーから調和するよう自動で計算する
 * （テーマカラーから accent を導出するのと同じ考え方）。
 * 各キーが null のエリアは既定の見た目になり、colors 自体が
 * null なら全エリアが既定の見た目になる。
 */
export interface SiteColors {
  /** 「参拝者登録をする」ボタンの色 */
  registerButton: string | null;
  /** ページ全体の背景色 */
  pageBackground: string | null;
  /** お題の箱の色 */
  themeBox: string | null;
  /** オープンチャットの箱の色 */
  chatBox: string | null;
  /** クーポンの「取得する」ボタンの色 */
  couponButton: string | null;
}

/** 色リクエストの対象。'theme' = テーマカラー、それ以外は colors の各キー。 */
export type SiteColorRequestArea = 'theme' | keyof SiteColors;

/**
 * 主催者が管理画面のカラーホイールで選んだ色を、連携中の AI へ
 * 伝えるためのリクエスト（最新の1件だけを持つ）。
 * ホイールは保存プレビュー専用のため、選んだ色そのものは設定に残らない。
 * そこで「AIに伝える」を押した時点の色をここに保存し、AI が色の変更を
 * 頼まれたときにまずこの値を読んで、その色を themeColor / colors へ
 * 適用する（適用の仕組みは従来の設定更新そのもの）。
 * 未送信は null。
 */
export interface SiteColorRequest {
  /** 選んだ色（#RRGGBB、小文字） */
  hex: string;
  /** その色の使い道 */
  area: SiteColorRequestArea;
  /** 送信した日時（ISO 8601） */
  updatedAt: string;
}

/** 特設サイトの表示設定一式（イベントドキュメントの siteSettings 項目）。 */
export interface SiteSettings {
  /**
   * テーマカラー（#RRGGBB）。サイトのタグ・ボタン・アクセントの色。
   * 未設定は null で、本家側が初詣の赤（#d93a2b）に倒す。
   */
  themeColor: string | null;
  /**
   * エリア別の色（ベースカラー）。AI連携からのみ変更する想定で、
   * 管理画面には編集欄を持たない。null = 全エリア既定の見た目。
   */
  colors: SiteColors | null;
  /**
   * カラーホイールから AI へ送った色のリクエスト（最新の1件）。
   * 色そのものの適用先ではなく「AIへの伝言」。AI が色変更時に読む。
   * 未送信は null。
   */
  colorRequest: SiteColorRequest | null;
  topVisual: SiteTopVisual;
  /** トップの説明エリアのブロック（終了後のトップの主体） */
  topBlocks: SiteBlock[];
  /** 地図ブロックに出す住所 */
  mapAddress: string;
  /** 地図ブロックの補足（駐車場など） */
  mapNote: string;
  /**
   * 主催者ページ（特設サイト左カラム「主催者」）に出す主催者名。
   * 未設定は空文字で、本家側がイベント名などに倒す想定。
   */
  organizerName: string;
  /** 主催者ページに出す紹介文。未設定は空文字。 */
  organizerProfile: string;
  /** 主催者ページに出す連絡先（電話・メール・住所などの自由文）。未設定は空文字。 */
  organizerContact: string;
  notices: SiteNotice[];
  /** タイムテーブル（当日の予定）。空ならサイトに出さない。 */
  timetable: SiteTimetableEntry[];
  theme: SiteThemeSettings;
  /**
   * お題の投稿を SNS 投稿キュー（Threads / Instagram）へ流すかどうか。
   * 既定は無効（false）。有効にすると、お題への投稿がそのまま
   * 投稿キューに入り、主催者側の Muse が半自動で投稿する
   * （lib/event-social.ts）。
   */
  snsPostEnabled: boolean;
  /**
   * SNS投稿キューの確認フィルター（主催者の確認に回す条件）。
   * 未保存の間は DEFAULT_SNS_FILTERS。最大 MAX_SNS_FILTERS 件。
   */
  snsFilters: string[];
  /**
   * 法務情報（利用規約・プライバシーポリシー・FAQ・特商法）。
   * 未編集の項目は null で、本家側が既定文面に倒す。
   */
  legal: SiteLegal;
  /**
   * SEO 設定（タイトル・ディスクリプション・キーワード）。
   * 未編集の項目は null で、本家側が自動生成の文面に倒す。
   */
  seo: SiteSeo;
  /**
   * 独自ドメインの申請ミラー（表示専用）。
   * 正は本家（push-taro.com）の customDomains レジストリで、ここには
   * 申請したホスト名と最後に確認した状態だけを写す。コンソールの
   * 独自ドメイン欄を開くたびに本家へ照会して更新する
   * （lib/custom-domain-server.ts）。
   */
  customDomain: SiteCustomDomain | null;
  /**
   * チャット設定（問い合わせチャット／オープンチャット）。
   * マスター＋表示（画面を出すか）＋相手ペアごとの機能オンオフを持つ。
   * 検証・正規化はこのファイルのチャット節、読み書きは
   * lib/event-chat.ts / lib/event-chat-store.ts。
   */
  chat: SiteChatSettings;
}

/** 独自ドメインの申請ミラー（SiteSettings.customDomain）。 */
export interface SiteCustomDomain {
  hostname: string;
  status: 'pending' | 'active' | 'disabled';
}

/** 説明ページ（sitePages サブコレクションのドキュメント）。 */
export interface SitePage {
  id: string;
  title: string;
  topImageUrl: string | null;
  /**
   * 特設サイトのトップ紹介セクションで画像を置く側。
   * 導入前に作られたページには項目自体が無く、'left'（左）に倒す。
   */
  introImageSide: 'left' | 'right';
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** お題への投稿（themePosts サブコレクションのドキュメント）。 */
export interface ThemePost {
  id: string;
  /**
   * 投稿者の memberId（出店者は `exhibitor:{id}`）。ブロック相手の
   * 投稿を隠す判定用で、公開応答には出さない。
   */
  memberId: string;
  /** 投稿者の表示名（任意入力。未入力は空文字で、表示側が「参拝者さん」に倒す） */
  name: string;
  text: string;
  /** 主催者が非表示にしたかどうか */
  hidden: boolean;
  createdAt: string;
}

export const MAX_SITE_BLOCKS = 30;
export const MAX_BLOCK_HEADING_LENGTH = 60;
export const MAX_BLOCK_TEXT_LENGTH = 1000;
export const MAX_BLOCK_LINK_LABEL_LENGTH = 40;
export const MAX_TOP_VISUAL_IMAGES = 7;
export const MAX_SITE_NOTICES = 10;
export const MAX_SITE_NOTICE_TEXT_LENGTH = 120;
export const MAX_TIMETABLE_ENTRIES = 30;
export const MAX_TIMETABLE_TITLE_LENGTH = 40;
export const MAX_TIMETABLE_NOTE_LENGTH = 80;
export const MAX_MAP_ADDRESS_LENGTH = 120;
export const MAX_MAP_NOTE_LENGTH = 200;
/** 主催者名の文字数上限（住所と同じ120文字。要確認）。 */
export const MAX_ORGANIZER_NAME_LENGTH = 120;
/** 主催者の紹介文の文字数上限（本文ブロックと同じ1000文字。要確認）。 */
export const MAX_ORGANIZER_PROFILE_LENGTH = 1000;
/** 主催者の連絡先の文字数上限（地図の補足と同じ200文字。要確認）。 */
export const MAX_ORGANIZER_CONTACT_LENGTH = 200;
export const MAX_THEME_TITLE_LENGTH = 60;
export const MAX_SITE_PAGE_TITLE_LENGTH = 60;
export const MAX_THEME_POST_TEXT_LENGTH = 200;
export const MAX_THEME_POST_NAME_LENGTH = 20;
/** 公開 API が返すお題投稿の最大件数（新しい順）。 */
export const MAX_PUBLIC_THEME_POSTS = 50;

/** 利用規約・プライバシーポリシーの本文の文字数上限。 */
export const MAX_LEGAL_TEXT_LENGTH = 10000;
/** FAQ の最大件数。 */
export const MAX_FAQ_ITEMS = 20;
/** FAQ の質問の文字数上限。 */
export const MAX_FAQ_QUESTION_LENGTH = 120;
/** FAQ の回答の文字数上限。 */
export const MAX_FAQ_ANSWER_LENGTH = 1000;
/** 特商法: 事業者名の文字数上限。 */
export const MAX_TOKUSHO_NAME_LENGTH = 120;
/** 特商法: 運営責任者の文字数上限。 */
export const MAX_TOKUSHO_REPRESENTATIVE_LENGTH = 60;
/** 特商法: 所在地の文字数上限。 */
export const MAX_TOKUSHO_ADDRESS_LENGTH = 200;
/** 特商法: 電話番号の文字数上限。 */
export const MAX_TOKUSHO_PHONE_LENGTH = 20;
/** 特商法: メールアドレスの文字数上限。 */
export const MAX_TOKUSHO_EMAIL_LENGTH = 120;
/** 特商法: 追記の文字数上限。 */
export const MAX_TOKUSHO_NOTE_LENGTH = 1000;

/** SEO: タイトルの文字数上限。 */
export const MAX_SEO_TITLE_LENGTH = 60;
/** SEO: ディスクリプションの文字数上限。 */
export const MAX_SEO_DESCRIPTION_LENGTH = 160;
/** SEO: キーワードの文字数上限。 */
export const MAX_SEO_KEYWORDS_LENGTH = 200;

/**
 * 利用規約の既定文面（要確認: 文面は石井さんの確認待ち）。
 * 主催者が書き換えていない間はこの文面が効く。実際の挙動
 * （端末認証のみ・電話番号を集めない・おみくじ/ガチャは1人1回・
 * データはイベント終了時に削除）に合わせてある。
 */
export const DEFAULT_TERMS_TEXT = `この利用規約（以下「本規約」）は、本特設サイトおよび本イベントの参加者向けサービス（以下「本サービス」）の利用条件を定めるものです。本サービスは、主催者が Push-taro 初詣（Push-taro.com）の仕組みを使って提供しています。参拝者（以下「利用者」）は、本規約に同意のうえ本サービスをご利用ください。

第1条（登録）
1. 本サービスへの登録は、端末認証（タップ認証）のみで行います。電話番号・氏名・住所などの個人情報の登録は不要です。
2. 登録はお使いの端末ごとに有効です。端末を変更した場合は、新しい端末で改めて登録してください。

第2条（クーポン・特典）
1. クーポン・特典は、主催者および協賛店がそれぞれの条件で提供するものです。内容・利用条件・有効期限は各クーポンの表示に従ってください。
2. クーポンの換金・転売・譲渡はできません。

第3条（おみくじ・ガチャ）
おみくじとガチャは、開催期間中、1人につき1回限りです。

第4条（お題への投稿）
1. お題への投稿は主催者が内容を確認します。公序良俗に反するもの、他者を誹謗中傷するもの、個人情報を含むものなどは、表示しないことがあります。
2. 投稿の権利は投稿者に帰属しますが、主催者は本サービスおよび特設サイトでの表示のために投稿を利用できます。

第5条（プッシュ通知）
本サービスは、登録した端末にプッシュ通知を送ります。通知は、参加者画面や端末の設定からいつでも止めることができます。

第6条（禁止事項）
利用者は、次の行為をしてはなりません。
・法令または公序良俗に違反する行為
・他の利用者、主催者、協賛店、その他第三者の権利を侵害する行為
・本サービスの運営を妨げる行為
・不正な方法でクーポン・特典を取得する行為

第7条（データの削除）
登録情報・投稿などのデータは、イベントの終了時に削除されます。特設サイトは終了後も残りますが、残るのは説明・告知・地図などの公開情報だけです。

第8条（免責）
主催者および Push-taro.com の運営者は、本サービスの利用により生じた損害について、故意または重過失がある場合を除き、責任を負いません。クーポン・特典は、提供する主催者・協賛店の責任で提供されます。

第9条（規約の変更）
本規約は、必要に応じて変更されることがあります。変更後の規約は、特設サイトに表示した時点から効力を持ちます。`;

/**
 * プライバシーポリシーの既定文面（要確認: 文面は石井さんの確認待ち）。
 * 「何も取らない形」（電話番号を集めない・位置情報を取らない・
 * データはイベント終了時に削除）の実際の挙動に合わせてある。
 */
export const DEFAULT_PRIVACY_TEXT = `本特設サイトおよび本イベントの参加者向けサービス（以下「本サービス」）における情報の取り扱いについて説明します。本サービスは、主催者が Push-taro 初詣（Push-taro.com）の仕組みを使って提供しています。

1. 取得する情報
本サービスは、電話番号・氏名・住所・メールアドレスなどの個人情報を取得しません。取得するのは、次の情報だけです。
・端末認証のための識別子（端末ごとに発行されるID）
・プッシュ通知を送るための端末トークン
・クーポンの取得・利用、おみくじ・ガチャの実施記録
・お題への投稿内容（表示名は任意入力です）

2. 利用目的
取得した情報は、クーポン・特典の提供、プッシュ通知の配信、おみくじ・ガチャの実施、お題投稿の表示、本サービスの運営のためにだけ使います。

3. 第三者提供
取得した情報を、本人の同意なく第三者に提供することはありません。ただし、システムの運用に必要な範囲で、Push-taro.com の運営者およびその利用するクラウドサービス（Google Cloud / Firebase）が情報を処理します。

4. 位置情報
本サービスは、利用者の位置情報を取得しません。

5. データの削除
登録情報などのデータは、イベントの終了時に削除されます。開催期間中も、主催者に削除を求めることができます。

6. お問い合わせ
情報の取り扱いに関するお問い合わせは、特定商取引法に基づく表記に記載の主催者の連絡先までお願いします。`;

/** FAQ の既定の組（要確認: 文面は石井さんの確認待ち）。 */
export const DEFAULT_FAQ_ITEMS: readonly SiteFaqItem[] = [
  {
    q: '登録に電話番号は必要ですか？',
    a: '必要ありません。登録は端末認証（タップ認証）だけで、電話番号・氏名などの個人情報は登録しません。',
  },
  {
    q: 'アプリのインストールは必要ですか？',
    a: '必要ありません。ブラウザで開き、ホーム画面に追加するだけで使えます。',
  },
  {
    q: 'クーポンはどうやって使いますか？',
    a: 'お店で、クーポンの画面（QRコード）を店員さんに見せてください。取得したクーポンは参加者画面から確認できます。',
  },
  {
    q: 'おみくじ・ガチャは何回できますか？',
    a: 'どちらも開催期間中、1人につき1回限りです。',
  },
  {
    q: 'プッシュ通知を止めるにはどうすればいいですか？',
    a: '参加者画面の通知設定、またはお使いの端末の設定から止めることができます。',
  },
  {
    q: 'スマホを機種変更したらどうなりますか？',
    a: '参拝者画面の「引き継ぎ・連携」で認証アプリと連携しておくと、新しい端末で復旧IDとコードを入力して、クーポンやおみくじ・ガチャの記録を引き継げます。連携していない場合は、新しい端末では改めて登録してください（記録は引き継げません）。プッシュ通知は、新しい端末で改めて登録すると届きます。',
  },
];

/** 法務情報の初期値（全項目 未編集 = null）。 */
export function emptySiteLegal(): SiteLegal {
  return { termsText: null, privacyText: null, faqItems: null, tokusho: null };
}

/** SEO 設定の初期値（全項目 未編集 = null）。 */
export function emptySiteSeo(): SiteSeo {
  return { title: null, description: null, keywords: null };
}

export function emptySiteSettings(): SiteSettings {
  return {
    themeColor: null,
    colors: null,
    colorRequest: null,
    topVisual: { mode: 'single', images: [] },
    topBlocks: [],
    mapAddress: '',
    mapNote: '',
    organizerName: '',
    organizerProfile: '',
    organizerContact: '',
    notices: [],
    timetable: [],
    theme: { enabled: false, title: '' },
    snsPostEnabled: false,
    snsFilters: [...DEFAULT_SNS_FILTERS],
    legal: emptySiteLegal(),
    seo: emptySiteSeo(),
    customDomain: null,
    chat: emptySiteChatSettings(),
  };
}

function isHttpsUrl(value: string): boolean {
  return value.startsWith('https://');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

// ─── 有効フラグ ───

/** 読み取り用: 特設サイトの有効フラグ。true のみ有効。 */
export function parseSiteEnabled(value: unknown): boolean {
  return value === true;
}

/** 保存時検証: 特設サイトの有効フラグ。未指定はオフ。 */
export function normalizeSiteEnabled(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input !== 'boolean') {
    throw new Error('特設サイトの設定形式が不正です');
  }
  return input;
}

// ─── ブロック ───

function normalizeBlockLevel(input: unknown): 2 | 3 {
  if (input === undefined || input === null || input === 2) return 2;
  if (input === 3) return 3;
  throw new Error('見出しの種類が不正です');
}

function parseBlockLevel(value: unknown): 2 | 3 {
  return value === 3 ? 3 : 2;
}

function normalizeBlockText(input: unknown, label: string): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (text.length > MAX_BLOCK_TEXT_LENGTH) {
    throw new Error(`${label}は${MAX_BLOCK_TEXT_LENGTH}文字までです`);
  }
  return text;
}

function normalizeBlockHeading(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('見出しの形式が不正です');
  const heading = input.trim();
  if (heading.length > MAX_BLOCK_HEADING_LENGTH) {
    throw new Error(`見出しは${MAX_BLOCK_HEADING_LENGTH}文字までです`);
  }
  return heading;
}

function normalizeImageUrl(input: unknown, label: string): string {
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const url = input.trim();
  if (!url || !isHttpsUrl(url)) {
    throw new Error(`${label}は https:// で始まる必要があります`);
  }
  return url;
}

function normalizeBlock(item: unknown): SiteBlock {
  const record = asRecord(item);
  if (!record) throw new Error('ブロックの形式が不正です');
  switch (record.type) {
    case 'text': {
      const text = normalizeBlockText(record.text, '本文');
      if (!text) throw new Error('本文を入力してください');
      return { type: 'text', text };
    }
    case 'heading-text': {
      const heading = normalizeBlockHeading(record.heading);
      if (!heading) throw new Error('見出しを入力してください');
      return {
        type: 'heading-text',
        level: normalizeBlockLevel(record.level),
        heading,
        text: normalizeBlockText(record.text, '本文'),
      };
    }
    case 'image':
      return {
        type: 'image',
        imageUrl: normalizeImageUrl(record.imageUrl, '画像URL'),
      };
    case 'text-image': {
      const text = normalizeBlockText(record.text, '本文');
      if (!text) throw new Error('本文を入力してください');
      const side = record.imageSide;
      if (side !== undefined && side !== 'left' && side !== 'right') {
        throw new Error('画像の配置が不正です');
      }
      return {
        type: 'text-image',
        level: normalizeBlockLevel(record.level),
        heading: normalizeBlockHeading(record.heading),
        text,
        imageUrl: normalizeImageUrl(record.imageUrl, '画像URL'),
        imageSide: side === 'left' ? 'left' : 'right',
      };
    }
    case 'images-row': {
      if (!Array.isArray(record.imageUrls)) {
        throw new Error('画像の形式が不正です');
      }
      const urls = record.imageUrls
        .map((url) => (typeof url === 'string' ? url.trim() : ''))
        .filter((url) => url.length > 0);
      if (urls.length !== 3) {
        throw new Error('横並びの画像は3枚ちょうど指定してください');
      }
      for (const url of urls) {
        if (!isHttpsUrl(url)) {
          throw new Error('画像URLは https:// で始まる必要があります');
        }
      }
      return { type: 'images-row', imageUrls: urls };
    }
    case 'link': {
      if (typeof record.label !== 'string' || !record.label.trim()) {
        throw new Error('リンクの文字を入力してください');
      }
      const label = record.label.trim();
      if (label.length > MAX_BLOCK_LINK_LABEL_LENGTH) {
        throw new Error(
          `リンクの文字は${MAX_BLOCK_LINK_LABEL_LENGTH}文字までです`,
        );
      }
      if (
        record.pageId !== undefined &&
        record.pageId !== null &&
        typeof record.pageId !== 'string'
      ) {
        throw new Error('リンク先の形式が不正です');
      }
      if (
        record.url !== undefined &&
        record.url !== null &&
        typeof record.url !== 'string'
      ) {
        throw new Error('リンク先の形式が不正です');
      }
      const pageId =
        typeof record.pageId === 'string' ? record.pageId.trim() : '';
      const url = typeof record.url === 'string' ? record.url.trim() : '';
      if (pageId && url) {
        throw new Error('リンク先はページかURLのどちらか一方にしてください');
      }
      if (!pageId && !url) {
        throw new Error('リンク先を選んでください');
      }
      if (url) {
        return {
          type: 'link',
          label,
          url: normalizeImageUrl(record.url, 'リンクURL'),
        };
      }
      return { type: 'link', label, pageId };
    }
    default:
      throw new Error('ブロックの種類が不正です');
  }
}

/** 保存時検証: ブロック配列。 */
export function normalizeSiteBlocks(input: unknown): SiteBlock[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('ブロックの形式が不正です');
  if (input.length > MAX_SITE_BLOCKS) {
    throw new Error(`ブロックは最大${MAX_SITE_BLOCKS}件までです`);
  }
  return input.map(normalizeBlock);
}

function parseBlock(item: unknown): SiteBlock | null {
  const record = asRecord(item);
  if (!record) return null;
  const text = typeof record.text === 'string' ? record.text.trim().slice(0, MAX_BLOCK_TEXT_LENGTH) : '';
  const heading =
    typeof record.heading === 'string'
      ? record.heading.trim().slice(0, MAX_BLOCK_HEADING_LENGTH)
      : '';
  const imageUrl =
    typeof record.imageUrl === 'string' && isHttpsUrl(record.imageUrl.trim())
      ? record.imageUrl.trim()
      : null;
  switch (record.type) {
    case 'text':
      return text ? { type: 'text', text } : null;
    case 'heading-text':
      return heading
        ? { type: 'heading-text', level: parseBlockLevel(record.level), heading, text }
        : null;
    case 'image':
      return imageUrl ? { type: 'image', imageUrl } : null;
    case 'text-image':
      return text && imageUrl
        ? {
            type: 'text-image',
            level: parseBlockLevel(record.level),
            heading,
            text,
            imageUrl,
            imageSide: record.imageSide === 'left' ? 'left' : 'right',
          }
        : null;
    case 'images-row': {
      if (!Array.isArray(record.imageUrls)) return null;
      const urls = record.imageUrls
        .map((url) => (typeof url === 'string' ? url.trim() : ''))
        .filter((url) => url && isHttpsUrl(url))
        .slice(0, 3);
      return urls.length === 3 ? { type: 'images-row', imageUrls: urls } : null;
    }
    case 'link': {
      const label =
        typeof record.label === 'string'
          ? record.label.trim().slice(0, MAX_BLOCK_LINK_LABEL_LENGTH)
          : '';
      if (!label) return null;
      const pageId =
        typeof record.pageId === 'string' ? record.pageId.trim() : '';
      if (pageId) return { type: 'link', label, pageId };
      const url =
        typeof record.url === 'string' && isHttpsUrl(record.url.trim())
          ? record.url.trim()
          : null;
      return url ? { type: 'link', label, url } : null;
    }
    default:
      return null;
  }
}

/** 読み取り用: ブロック配列。不正なブロックは捨て、上限で切る。 */
export function parseSiteBlocks(value: unknown): SiteBlock[] {
  if (!Array.isArray(value)) return [];
  const blocks: SiteBlock[] = [];
  for (const item of value) {
    const block = parseBlock(item);
    if (block) {
      blocks.push(block);
      if (blocks.length >= MAX_SITE_BLOCKS) break;
    }
  }
  return blocks;
}

// ─── 設定一式 ───

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function normalizeTopVisual(input: unknown): SiteTopVisual {
  const record = asRecord(input);
  if (!record) return { mode: 'single', images: [] };
  const mode = record.mode;
  if (mode !== undefined && mode !== 'single' && mode !== 'scrub') {
    throw new Error('トップ画像の形式が不正です');
  }
  if (!Array.isArray(record.images)) {
    if (record.images !== undefined) {
      throw new Error('トップ画像の形式が不正です');
    }
    return { mode: mode === 'scrub' ? 'scrub' : 'single', images: [] };
  }
  if (record.images.length > MAX_TOP_VISUAL_IMAGES) {
    throw new Error(`トップ画像は最大${MAX_TOP_VISUAL_IMAGES}枚までです`);
  }
  const images = record.images.map((url) => normalizeImageUrl(url, 'トップ画像URL'));
  return { mode: mode === 'scrub' ? 'scrub' : 'single', images };
}

function parseTopVisual(value: unknown): SiteTopVisual {
  const record = asRecord(value);
  if (!record || !Array.isArray(record.images)) {
    return { mode: 'single', images: [] };
  }
  const images = record.images
    .map((url) => (typeof url === 'string' ? url.trim() : ''))
    .filter((url) => url && isHttpsUrl(url))
    .slice(0, MAX_TOP_VISUAL_IMAGES);
  return { mode: record.mode === 'scrub' ? 'scrub' : 'single', images };
}

const THEME_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * 保存時検証: テーマカラー。未指定・空は null（サイト既定＝初詣の赤）。
 * #RRGGBB 形式のみを受け付け、小文字に正規化する。
 */
export function normalizeThemeColor(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('テーマカラーの形式が不正です');
  }
  const value = input.trim();
  if (!value) return null;
  if (!THEME_COLOR_PATTERN.test(value)) {
    throw new Error('テーマカラーは #RRGGBB の形式で指定してください');
  }
  return value.toLowerCase();
}

/** 読み取り用: テーマカラー。#RRGGBB 形式でなければ null に倒す。 */
export function parseThemeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return THEME_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null;
}

function siteColorsFromRecord(
  record: Record<string, unknown>,
): SiteColors {
  return {
    registerButton: parseThemeColor(record.registerButton),
    pageBackground: parseThemeColor(record.pageBackground),
    themeBox: parseThemeColor(record.themeBox),
    chatBox: parseThemeColor(record.chatBox),
    couponButton: parseThemeColor(record.couponButton),
  };
}

/**
 * 保存時検証: エリア別の色一式。colors 自体が未指定・null・
 * オブジェクトでなければ null（= 全エリア既定の見た目）。
 * 各キーは #RRGGBB のときだけ小文字化して残し、それ以外
 * （未指定・null・形式違い）は null に倒す。AI の一式置き換えで
 * 1キーの形式違いが他の設定まで巻き込んで弾かないよう、
 * テーマカラーと違って例外にはしない。
 */
export function normalizeSiteColors(input: unknown): SiteColors | null {
  const record = asRecord(input);
  if (!record) return null;
  return siteColorsFromRecord(record);
}

/** 読み取り用: エリア別の色一式。保存時と同じく寛容に倒す。 */
export function parseSiteColors(value: unknown): SiteColors | null {
  const record = asRecord(value);
  if (!record) return null;
  return siteColorsFromRecord(record);
}

const SITE_COLOR_REQUEST_AREAS: readonly SiteColorRequestArea[] = [
  'theme',
  'registerButton',
  'pageBackground',
  'themeBox',
  'chatBox',
  'couponButton',
];

/**
 * 色リクエスト1件の共通の読み解き。色・対象・日時のどれか1つでも
 * 形式が合わなければ、リクエスト自体が無かったものとして null に倒す
 * （colors と同じ寛容さ。伝言1件の形式違いで設定一式の保存や読み取りを
 * 巻き込んで失敗させないため）。日時は ISO 8601 に正規化して返す。
 */
function siteColorRequestFromRecord(
  record: Record<string, unknown>,
): SiteColorRequest | null {
  const hex = parseThemeColor(record.hex);
  if (!hex) return null;
  const area =
    typeof record.area === 'string' &&
    (SITE_COLOR_REQUEST_AREAS as readonly string[]).includes(record.area)
      ? (record.area as SiteColorRequestArea)
      : null;
  if (!area) return null;
  if (typeof record.updatedAt !== 'string') return null;
  const time = Date.parse(record.updatedAt);
  if (Number.isNaN(time)) return null;
  return { hex, area, updatedAt: new Date(time).toISOString() };
}

/** 保存時検証: 色リクエスト。未指定・形式違いは null（= 未送信）に倒す。 */
export function normalizeSiteColorRequest(
  input: unknown,
): SiteColorRequest | null {
  const record = asRecord(input);
  if (!record) return null;
  return siteColorRequestFromRecord(record);
}

/** 読み取り用: 色リクエスト。保存時と同じく寛容に倒す。 */
export function parseSiteColorRequest(
  value: unknown,
): SiteColorRequest | null {
  const record = asRecord(value);
  if (!record) return null;
  return siteColorRequestFromRecord(record);
}

function normalizeNotices(input: unknown): SiteNotice[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('告知の形式が不正です');
  const notices: SiteNotice[] = [];
  for (const item of input) {
    const record = asRecord(item);
    if (!record) throw new Error('告知の形式が不正です');
    const date = typeof record.date === 'string' ? record.date.trim() : '';
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!date && !text) continue;
    if (!DATE_PATTERN.test(date)) {
      throw new Error('告知の日付は YYYY-MM-DD 形式で入力してください');
    }
    if (!text) throw new Error('告知の本文を入力してください');
    if (text.length > MAX_SITE_NOTICE_TEXT_LENGTH) {
      throw new Error(`告知の本文は${MAX_SITE_NOTICE_TEXT_LENGTH}文字までです`);
    }
    notices.push({ date, text });
  }
  if (notices.length > MAX_SITE_NOTICES) {
    throw new Error(`告知は最大${MAX_SITE_NOTICES}件までです`);
  }
  return notices;
}

function parseNotices(value: unknown): SiteNotice[] {
  if (!Array.isArray(value)) return [];
  const notices: SiteNotice[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) continue;
    const date = typeof record.date === 'string' ? record.date.trim() : '';
    const text =
      typeof record.text === 'string'
        ? record.text.trim().slice(0, MAX_SITE_NOTICE_TEXT_LENGTH)
        : '';
    if (DATE_PATTERN.test(date) && text) {
      notices.push({ date, text });
      if (notices.length >= MAX_SITE_NOTICES) break;
    }
  }
  return notices;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeTimetable(input: unknown): SiteTimetableEntry[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('タイムテーブルの形式が不正です');
  const entries: SiteTimetableEntry[] = [];
  for (const item of input) {
    const record = asRecord(item);
    if (!record) throw new Error('タイムテーブルの形式が不正です');
    const time = typeof record.time === 'string' ? record.time.trim() : '';
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const note = typeof record.note === 'string' ? record.note.trim() : '';
    if (record.note !== undefined && record.note !== null && typeof record.note !== 'string') {
      throw new Error('タイムテーブルの補足の形式が不正です');
    }
    // 全部空の行は編集画面の未入力行として捨てる（告知と同じ扱い）
    if (!time && !title && !note) continue;
    if (!TIME_PATTERN.test(time)) {
      throw new Error('タイムテーブルの時刻は HH:MM 形式で入力してください');
    }
    if (!title) throw new Error('タイムテーブルの予定を入力してください');
    if (title.length > MAX_TIMETABLE_TITLE_LENGTH) {
      throw new Error(
        `タイムテーブルの予定は${MAX_TIMETABLE_TITLE_LENGTH}文字までです`,
      );
    }
    if (note.length > MAX_TIMETABLE_NOTE_LENGTH) {
      throw new Error(
        `タイムテーブルの補足は${MAX_TIMETABLE_NOTE_LENGTH}文字までです`,
      );
    }
    entries.push(note ? { time, title, note } : { time, title });
  }
  if (entries.length > MAX_TIMETABLE_ENTRIES) {
    throw new Error(
      `タイムテーブルは最大${MAX_TIMETABLE_ENTRIES}件までです`,
    );
  }
  return entries;
}

function parseTimetable(value: unknown): SiteTimetableEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: SiteTimetableEntry[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) continue;
    const time = typeof record.time === 'string' ? record.time.trim() : '';
    const title =
      typeof record.title === 'string'
        ? record.title.trim().slice(0, MAX_TIMETABLE_TITLE_LENGTH)
        : '';
    if (!TIME_PATTERN.test(time) || !title) continue;
    const note =
      typeof record.note === 'string'
        ? record.note.trim().slice(0, MAX_TIMETABLE_NOTE_LENGTH)
        : '';
    entries.push(note ? { time, title, note } : { time, title });
    if (entries.length >= MAX_TIMETABLE_ENTRIES) break;
  }
  return entries;
}

function normalizeTheme(input: unknown): SiteThemeSettings {
  const record = asRecord(input);
  if (!record) return { enabled: false, title: '' };
  if (record.enabled !== undefined && typeof record.enabled !== 'boolean') {
    throw new Error('お題の設定形式が不正です');
  }
  if (record.title !== undefined && typeof record.title !== 'string') {
    throw new Error('お題の形式が不正です');
  }
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  if (title.length > MAX_THEME_TITLE_LENGTH) {
    throw new Error(`お題は${MAX_THEME_TITLE_LENGTH}文字までです`);
  }
  return { enabled: record.enabled === true, title };
}

function parseTheme(value: unknown): SiteThemeSettings {
  const record = asRecord(value);
  if (!record) return { enabled: false, title: '' };
  return {
    enabled: record.enabled === true,
    title:
      typeof record.title === 'string'
        ? record.title.trim().slice(0, MAX_THEME_TITLE_LENGTH)
        : '',
  };
}

function normalizeShortText(
  input: unknown,
  label: string,
  maxLength: number,
): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (text.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return text;
}

function parseShortText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/** 保存時検証: SNS投稿キューの確認フィルター。未指定は既定値（3件）。 */
export function normalizeSnsFilters(input: unknown): string[] {
  if (input === undefined || input === null) return [...DEFAULT_SNS_FILTERS];
  if (!Array.isArray(input)) {
    throw new Error('確認フィルターの形式が不正です');
  }
  const filters: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') {
      throw new Error('確認フィルターの形式が不正です');
    }
    const text = raw.trim();
    if (!text) continue;
    if (text.length > MAX_SNS_FILTER_LENGTH) {
      throw new Error(`確認フィルターは${MAX_SNS_FILTER_LENGTH}文字までです`);
    }
    filters.push(text);
  }
  if (filters.length > MAX_SNS_FILTERS) {
    throw new Error(`確認フィルターは${MAX_SNS_FILTERS}件までです`);
  }
  return filters;
}

/** 読み取り用: SNS投稿キューの確認フィルター。項目自体が無ければ既定値。 */
export function parseSnsFilters(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_SNS_FILTERS];
  return value
    .filter((raw): raw is string => typeof raw === 'string')
    .map((raw) => raw.trim().slice(0, MAX_SNS_FILTER_LENGTH))
    .filter((text) => text.length > 0)
    .slice(0, MAX_SNS_FILTERS);
}

const SITE_CUSTOM_DOMAIN_STATUSES: readonly SiteCustomDomain['status'][] = [
  'pending',
  'active',
  'disabled',
];

/** 保存時検証: 独自ドメインの申請ミラー。未指定・null は null。形が壊れていれば例外。 */
export function normalizeSiteCustomDomain(
  input: unknown,
): SiteCustomDomain | null {
  if (input === undefined || input === null) return null;
  const record = asRecord(input);
  if (!record) throw new Error('独自ドメインの形式が不正です');
  const hostname =
    typeof record.hostname === 'string'
      ? normalizeHostname(record.hostname)
      : null;
  if (!hostname || !isValidHostname(hostname)) {
    throw new Error('独自ドメインの形式が不正です');
  }
  if (
    !SITE_CUSTOM_DOMAIN_STATUSES.includes(
      record.status as SiteCustomDomain['status'],
    )
  ) {
    throw new Error('独自ドメインの状態が不正です');
  }
  return { hostname, status: record.status as SiteCustomDomain['status'] };
}

/** 読み取り用: 独自ドメインの申請ミラー。壊れていれば null に倒す。 */
export function parseSiteCustomDomain(value: unknown): SiteCustomDomain | null {
  const record = asRecord(value);
  if (!record) return null;
  const hostname =
    typeof record.hostname === 'string'
      ? normalizeHostname(record.hostname)
      : null;
  if (!hostname || !isValidHostname(hostname)) return null;
  if (
    !SITE_CUSTOM_DOMAIN_STATUSES.includes(
      record.status as SiteCustomDomain['status'],
    )
  ) {
    return null;
  }
  return { hostname, status: record.status as SiteCustomDomain['status'] };
}

/** 保存時検証: 特設サイト設定一式。 */
export function normalizeSiteSettings(input: unknown): SiteSettings {
  const record = asRecord(input);
  if (!record) throw new Error('特設サイト設定の形式が不正です');
  return {
    themeColor: normalizeThemeColor(record.themeColor),
    colors: normalizeSiteColors(record.colors),
    colorRequest: normalizeSiteColorRequest(record.colorRequest),
    topVisual: normalizeTopVisual(record.topVisual),
    topBlocks: normalizeSiteBlocks(record.topBlocks),
    mapAddress: normalizeShortText(record.mapAddress, '住所', MAX_MAP_ADDRESS_LENGTH),
    mapNote: normalizeShortText(record.mapNote, '地図の補足', MAX_MAP_NOTE_LENGTH),
    organizerName: normalizeShortText(record.organizerName, '主催者名', MAX_ORGANIZER_NAME_LENGTH),
    organizerProfile: normalizeShortText(record.organizerProfile, '主催者の紹介文', MAX_ORGANIZER_PROFILE_LENGTH),
    organizerContact: normalizeShortText(record.organizerContact, '主催者の連絡先', MAX_ORGANIZER_CONTACT_LENGTH),
    notices: normalizeNotices(record.notices),
    timetable: normalizeTimetable(record.timetable),
    theme: normalizeTheme(record.theme),
    snsPostEnabled: record.snsPostEnabled === true,
    snsFilters: normalizeSnsFilters(record.snsFilters),
    legal: normalizeSiteLegal(record.legal),
    seo: normalizeSiteSeo(record.seo),
    customDomain: normalizeSiteCustomDomain(record.customDomain),
    chat: normalizeSiteChatSettings(record.chat),
  };
}

/** 読み取り用: 特設サイト設定一式。未設定は既定値に倒す。 */
export function parseSiteSettings(value: unknown): SiteSettings {
  const record = asRecord(value);
  if (!record) return emptySiteSettings();
  return {
    themeColor: parseThemeColor(record.themeColor),
    colors: parseSiteColors(record.colors),
    colorRequest: parseSiteColorRequest(record.colorRequest),
    topVisual: parseTopVisual(record.topVisual),
    topBlocks: parseSiteBlocks(record.topBlocks),
    mapAddress: parseShortText(record.mapAddress, MAX_MAP_ADDRESS_LENGTH),
    mapNote: parseShortText(record.mapNote, MAX_MAP_NOTE_LENGTH),
    organizerName: parseShortText(record.organizerName, MAX_ORGANIZER_NAME_LENGTH),
    organizerProfile: parseShortText(record.organizerProfile, MAX_ORGANIZER_PROFILE_LENGTH),
    organizerContact: parseShortText(record.organizerContact, MAX_ORGANIZER_CONTACT_LENGTH),
    notices: parseNotices(record.notices),
    timetable: parseTimetable(record.timetable),
    theme: parseTheme(record.theme),
    snsPostEnabled: record.snsPostEnabled === true,
    snsFilters: parseSnsFilters(record.snsFilters),
    legal: parseSiteLegal(record.legal),
    seo: parseSiteSeo(record.seo),
    customDomain: parseSiteCustomDomain(record.customDomain),
    chat: parseSiteChatSettings(record.chat),
  };
}

// ─── 法務情報 ───

const TOKUSHO_PHONE_PATTERN = /^\+?[0-9][0-9\s-]*$/;
const TOKUSHO_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 保存時検証: 法務の本文（利用規約・プライバシーポリシー）。
 * 未指定・空は null（= 未編集。本家側が既定文面に倒す）。
 */
function normalizeLegalText(input: unknown, label: string): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (!text) return null;
  if (text.length > MAX_LEGAL_TEXT_LENGTH) {
    throw new Error(`${label}は${MAX_LEGAL_TEXT_LENGTH}文字までです`);
  }
  return text;
}

/** 読み取り用: 法務の本文。不正な値は null に倒す。 */
function parseLegalText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, MAX_LEGAL_TEXT_LENGTH);
  return text ? text : null;
}

/**
 * 保存時検証: FAQ の組。未指定・空配列は null（= 未編集）。
 * 質問・回答の両方が空の行は編集画面の未入力行として捨てる。
 */
function normalizeFaqItems(input: unknown): SiteFaqItem[] | null {
  if (input === undefined || input === null) return null;
  if (!Array.isArray(input)) throw new Error('FAQの形式が不正です');
  const items: SiteFaqItem[] = [];
  for (const item of input) {
    const record = asRecord(item);
    if (!record) throw new Error('FAQの形式が不正です');
    const q = typeof record.q === 'string' ? record.q.trim() : '';
    const a = typeof record.a === 'string' ? record.a.trim() : '';
    if (
      (record.q !== undefined && record.q !== null && typeof record.q !== 'string') ||
      (record.a !== undefined && record.a !== null && typeof record.a !== 'string')
    ) {
      throw new Error('FAQの形式が不正です');
    }
    if (!q && !a) continue;
    if (!q) throw new Error('FAQの質問を入力してください');
    if (!a) throw new Error('FAQの回答を入力してください');
    if (q.length > MAX_FAQ_QUESTION_LENGTH) {
      throw new Error(`FAQの質問は${MAX_FAQ_QUESTION_LENGTH}文字までです`);
    }
    if (a.length > MAX_FAQ_ANSWER_LENGTH) {
      throw new Error(`FAQの回答は${MAX_FAQ_ANSWER_LENGTH}文字までです`);
    }
    items.push({ q, a });
  }
  if (items.length > MAX_FAQ_ITEMS) {
    throw new Error(`FAQは最大${MAX_FAQ_ITEMS}件までです`);
  }
  return items.length > 0 ? items : null;
}

/** 読み取り用: FAQ の組。不正な行は捨て、1件も残らなければ null。 */
function parseFaqItems(value: unknown): SiteFaqItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: SiteFaqItem[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) continue;
    const q =
      typeof record.q === 'string'
        ? record.q.trim().slice(0, MAX_FAQ_QUESTION_LENGTH)
        : '';
    const a =
      typeof record.a === 'string'
        ? record.a.trim().slice(0, MAX_FAQ_ANSWER_LENGTH)
        : '';
    if (q && a) {
      items.push({ q, a });
      if (items.length >= MAX_FAQ_ITEMS) break;
    }
  }
  return items.length > 0 ? items : null;
}

function normalizeTokushoField(
  input: unknown,
  label: string,
  maxLength: number,
): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (text.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return text;
}

/**
 * 保存時検証: 特商法の表記。null は未設定。
 * フォームを保存する以上、電話番号は必須（未入力はエラー）。
 */
export function normalizeTokusho(input: unknown): SiteTokusho | null {
  if (input === undefined || input === null) return null;
  const record = asRecord(input);
  if (!record) throw new Error('特定商取引法表記の形式が不正です');
  const phone = normalizeTokushoField(
    record.phone,
    '電話番号',
    MAX_TOKUSHO_PHONE_LENGTH,
  );
  if (!phone) throw new Error('電話番号を入力してください');
  if (!TOKUSHO_PHONE_PATTERN.test(phone)) {
    throw new Error('電話番号の形式が不正です');
  }
  const email = normalizeTokushoField(
    record.email,
    'メールアドレス',
    MAX_TOKUSHO_EMAIL_LENGTH,
  );
  if (email && !TOKUSHO_EMAIL_PATTERN.test(email)) {
    throw new Error('メールアドレスの形式が不正です');
  }
  const note = normalizeTokushoField(
    record.additionalNote,
    '追記',
    MAX_TOKUSHO_NOTE_LENGTH,
  );
  return {
    businessName: normalizeTokushoField(
      record.businessName,
      '事業者名',
      MAX_TOKUSHO_NAME_LENGTH,
    ),
    representativeName: normalizeTokushoField(
      record.representativeName,
      '運営責任者',
      MAX_TOKUSHO_REPRESENTATIVE_LENGTH,
    ),
    address: normalizeTokushoField(
      record.address,
      '所在地',
      MAX_TOKUSHO_ADDRESS_LENGTH,
    ),
    phone,
    email,
    additionalNote: note ? note : null,
  };
}

/** 読み取り用: 特商法の表記。全項目が空なら未設定（null）に倒す。 */
export function parseTokusho(value: unknown): SiteTokusho | null {
  const record = asRecord(value);
  if (!record) return null;
  const tokusho: SiteTokusho = {
    businessName: parseShortText(record.businessName, MAX_TOKUSHO_NAME_LENGTH),
    representativeName: parseShortText(
      record.representativeName,
      MAX_TOKUSHO_REPRESENTATIVE_LENGTH,
    ),
    address: parseShortText(record.address, MAX_TOKUSHO_ADDRESS_LENGTH),
    phone: parseShortText(record.phone, MAX_TOKUSHO_PHONE_LENGTH),
    email: parseShortText(record.email, MAX_TOKUSHO_EMAIL_LENGTH),
    additionalNote:
      parseShortText(record.additionalNote, MAX_TOKUSHO_NOTE_LENGTH) || null,
  };
  const filled =
    tokusho.businessName ||
    tokusho.representativeName ||
    tokusho.address ||
    tokusho.phone ||
    tokusho.email ||
    tokusho.additionalNote;
  return filled ? tokusho : null;
}

/** 保存時検証: 法務情報一式。 */
export function normalizeSiteLegal(input: unknown): SiteLegal {
  if (input === undefined || input === null) return emptySiteLegal();
  const record = asRecord(input);
  if (!record) throw new Error('法務情報の形式が不正です');
  return {
    termsText: normalizeLegalText(record.termsText, '利用規約'),
    privacyText: normalizeLegalText(record.privacyText, 'プライバシーポリシー'),
    faqItems: normalizeFaqItems(record.faqItems),
    tokusho: normalizeTokusho(record.tokusho),
  };
}

/** 読み取り用: 法務情報一式。未設定の項目は null に倒す。 */
export function parseSiteLegal(value: unknown): SiteLegal {
  const record = asRecord(value);
  if (!record) return emptySiteLegal();
  return {
    termsText: parseLegalText(record.termsText),
    privacyText: parseLegalText(record.privacyText),
    faqItems: parseFaqItems(record.faqItems),
    tokusho: parseTokusho(record.tokusho),
  };
}

// ─── SEO 設定 ───

/**
 * 保存時検証: SEO の1項目。未指定・空は null（= 未編集。本家側と
 * 管理画面は自動生成の文面に倒す）。
 */
function normalizeSeoText(
  input: unknown,
  label: string,
  maxLength: number,
): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') throw new Error(`${label}の形式が不正です`);
  const text = input.trim();
  if (!text) return null;
  if (text.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return text;
}

/** 読み取り用: SEO の1項目。不正な値は null に倒し、上限で切る。 */
function parseSeoText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, maxLength);
  return text ? text : null;
}

/** 保存時検証: SEO 設定一式。 */
export function normalizeSiteSeo(input: unknown): SiteSeo {
  if (input === undefined || input === null) return emptySiteSeo();
  const record = asRecord(input);
  if (!record) throw new Error('SEO設定の形式が不正です');
  return {
    title: normalizeSeoText(record.title, 'タイトル', MAX_SEO_TITLE_LENGTH),
    description: normalizeSeoText(
      record.description,
      'ディスクリプション',
      MAX_SEO_DESCRIPTION_LENGTH,
    ),
    keywords: normalizeSeoText(
      record.keywords,
      'キーワード',
      MAX_SEO_KEYWORDS_LENGTH,
    ),
  };
}

/** 読み取り用: SEO 設定一式。未設定の項目は null に倒す。 */
export function parseSiteSeo(value: unknown): SiteSeo {
  const record = asRecord(value);
  if (!record) return emptySiteSeo();
  return {
    title: parseSeoText(record.title, MAX_SEO_TITLE_LENGTH),
    description: parseSeoText(record.description, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: parseSeoText(record.keywords, MAX_SEO_KEYWORDS_LENGTH),
  };
}

/** 'YYYY-MM-DD' を「YYYY年M月D日」に整える。形式が違えばそのまま返す。 */
function formatJapaneseDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value.trim();
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

/**
 * 住所から都道府県名と市区町村名を取り出す（自動生成用）。
 * 取れない部分は空文字。例: 「埼玉県飯能市中藤下郷23-21」
 * → { prefecture: '埼玉県', city: '飯能市' }。
 */
export function extractAreaNames(address: string): {
  prefecture: string;
  city: string;
} {
  const text = address.trim();
  const prefectureMatch = /^.+?[都道府県]/.exec(text);
  if (!prefectureMatch) return { prefecture: '', city: '' };
  const prefecture = prefectureMatch[0];
  const rest = text.slice(prefecture.length);
  const cityMatch = /^.+?[市区町村]/.exec(rest);
  return { prefecture, city: cityMatch ? cityMatch[0] : '' };
}

/**
 * SEO の自動生成の既定値（要確認: 文面は石井さんの確認待ち）。
 * 主催者が書き換えていない項目は、この文面が効く（本家側も未編集の
 * 項目は自動生成に倒す）。イベントの実データ（イベント名・住所・
 * 開催期間）だけで決定的に組み立てる純粋関数。
 */
export function defaultSiteSeo(input: {
  eventName: string;
  mapAddress: string;
  startDate: string;
  endDate: string;
}): { title: string; description: string; keywords: string } {
  const eventName = input.eventName.trim();
  const { prefecture, city } = extractAreaNames(input.mapAddress);

  const titleSuffix = '｜初詣特設サイト';
  let title = `${eventName}${titleSuffix}`;
  if (title.length > MAX_SEO_TITLE_LENGTH) {
    title =
      eventName.slice(0, MAX_SEO_TITLE_LENGTH - titleSuffix.length) +
      titleSuffix;
  }

  const period =
    input.startDate && input.endDate
      ? `開催期間は${formatJapaneseDate(input.startDate)}から${formatJapaneseDate(input.endDate)}まで。`
      : '';
  const place = input.mapAddress.trim()
    ? `会場は${input.mapAddress.trim()}。`
    : '';
  const description =
    `${eventName}の初詣特設サイトです。${period}${place}` +
    'お知らせやクーポン、おみくじ、アクセス情報をご覧いただけます。';
  const keywords = [
    eventName,
    '初詣',
    prefecture,
    city,
    city ? `${city} 初詣` : '',
    'Push-taro',
  ]
    .filter((word) => word.length > 0)
    .join('、');
  return {
    title,
    description: description.slice(0, MAX_SEO_DESCRIPTION_LENGTH),
    keywords: keywords.slice(0, MAX_SEO_KEYWORDS_LENGTH),
  };
}

// ─── フェーズ判定 ───

/**
 * 特設サイトのフェーズを決める（純粋関数）。
 * - 終了: イベントが終了状態・終了処理済み、または終了日を過ぎた
 * - 開催中: 開始日〜終了日の期間内
 * - 開催前: 開始日より前（登録を集める期間）
 * 日付は JST の 'YYYY-MM-DD' 同士の文字列比較で足りる。
 */
export function sitePhaseFor(
  event: {
    status: string;
    startDate: string;
    endDate: string;
    finalizedAt: string | null;
  },
  todayJst: string,
): SitePhase {
  if (event.status === 'ended' || event.finalizedAt) return 'ended';
  if (todayJst > event.endDate) return 'ended';
  if (todayJst < event.startDate) return 'before';
  return 'active';
}

// ─── 説明ページ ───

export interface SitePageInput {
  title: string;
  topImageUrl: string | null;
  introImageSide: 'left' | 'right';
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
}

/** 保存時検証: 説明ページの入力。 */
export function normalizeSitePageInput(input: unknown): SitePageInput {
  const record = asRecord(input);
  if (!record) throw new Error('ページの形式が不正です');
  if (typeof record.title !== 'string' || !record.title.trim()) {
    throw new Error('ページのタイトルを入力してください');
  }
  const title = record.title.trim();
  if (title.length > MAX_SITE_PAGE_TITLE_LENGTH) {
    throw new Error(`ページのタイトルは${MAX_SITE_PAGE_TITLE_LENGTH}文字までです`);
  }
  let topImageUrl: string | null = null;
  if (record.topImageUrl !== undefined && record.topImageUrl !== null && record.topImageUrl !== '') {
    topImageUrl = normalizeImageUrl(record.topImageUrl, 'トップ画像URL');
  }
  let introImageSide: 'left' | 'right' = 'left';
  if (record.introImageSide !== undefined && record.introImageSide !== null) {
    if (record.introImageSide !== 'left' && record.introImageSide !== 'right') {
      throw new Error('画像の配置が不正です');
    }
    introImageSide = record.introImageSide;
  }
  if (record.published !== undefined && typeof record.published !== 'boolean') {
    throw new Error('公開設定の形式が不正です');
  }
  let sortOrder = 0;
  if (record.sortOrder !== undefined && record.sortOrder !== null) {
    if (
      typeof record.sortOrder !== 'number' ||
      !Number.isInteger(record.sortOrder) ||
      record.sortOrder < 0 ||
      record.sortOrder > 9999
    ) {
      throw new Error('並び順が不正です');
    }
    sortOrder = record.sortOrder;
  }
  return {
    title,
    topImageUrl,
    introImageSide,
    blocks: normalizeSiteBlocks(record.blocks),
    published: record.published === true,
    sortOrder,
  };
}

/** 読み取り用: 説明ページのドキュメントを防御的に読む。 */
export function parseSitePage(
  id: string,
  data: Record<string, unknown> | null | undefined,
): SitePage {
  const toIso = (value: unknown): string => {
    if (typeof value === 'string') return value;
    const ts = value as { toDate?: () => Date } | null;
    return ts && typeof ts.toDate === 'function'
      ? ts.toDate().toISOString()
      : '';
  };
  return {
    id,
    title:
      typeof data?.title === 'string'
        ? data.title.trim().slice(0, MAX_SITE_PAGE_TITLE_LENGTH)
        : '',
    topImageUrl:
      typeof data?.topImageUrl === 'string' && isHttpsUrl(data.topImageUrl.trim())
        ? data.topImageUrl.trim()
        : null,
    introImageSide: data?.introImageSide === 'right' ? 'right' : 'left',
    blocks: parseSiteBlocks(data?.blocks),
    published: data?.published === true,
    sortOrder:
      typeof data?.sortOrder === 'number' && Number.isFinite(data.sortOrder)
        ? data.sortOrder
        : 0,
    createdAt: toIso(data?.createdAt),
    updatedAt: toIso(data?.updatedAt),
  };
}

// ─── お題の投稿 ───

export interface ThemePostInput {
  name: string;
  text: string;
}

/** 保存時検証: お題への投稿。本文は必須、名前は任意。 */
export function normalizeThemePostInput(input: unknown): ThemePostInput {
  const record = asRecord(input);
  if (!record) throw new Error('投稿の形式が不正です');
  if (typeof record.text !== 'string' || !record.text.trim()) {
    throw new Error('投稿の本文を入力してください');
  }
  const text = record.text.trim();
  if (text.length > MAX_THEME_POST_TEXT_LENGTH) {
    throw new Error(`投稿は${MAX_THEME_POST_TEXT_LENGTH}文字までです`);
  }
  let name = '';
  if (record.name !== undefined && record.name !== null) {
    if (typeof record.name !== 'string') {
      throw new Error('名前の形式が不正です');
    }
    name = record.name.trim();
    if (name.length > MAX_THEME_POST_NAME_LENGTH) {
      throw new Error(`名前は${MAX_THEME_POST_NAME_LENGTH}文字までです`);
    }
  }
  return { name, text };
}

/** 読み取り用: お題投稿のドキュメントを防御的に読む。 */
export function parseThemePost(
  id: string,
  data: Record<string, unknown> | null | undefined,
): ThemePost {
  const created = data?.createdAt as { toDate?: () => Date } | string | null;
  return {
    id,
    memberId: typeof data?.memberId === 'string' ? data.memberId : '',
    name:
      typeof data?.name === 'string'
        ? data.name.trim().slice(0, MAX_THEME_POST_NAME_LENGTH)
        : '',
    text:
      typeof data?.text === 'string'
        ? data.text.trim().slice(0, MAX_THEME_POST_TEXT_LENGTH)
        : '',
    hidden: data?.hidden === true,
    createdAt:
      typeof created === 'string'
        ? created
        : created && typeof created.toDate === 'function'
          ? created.toDate().toISOString()
          : '',
  };
}

// ─── チャット設定 ───

/**
 * 出店者ページのチャット（客↔出店者）の出し方。
 * - 'off': 出さない
 * - 'free': 無料で出す
 * - 'paid': 有料で出す（出店者ごとの有効化フラグが立った店だけ。
 *   有料にできるのは集金オプション契約がある場合だけ — ゲートは
 *   API 側で organizer レコードの billingOptionEnabled を見て弾く）
 */
export type ShopChatMode = 'off' | 'free' | 'paid';

/**
 * チャット設定（siteSettings.chat）。
 * 3層構造: マスター（enabled）／表示（displaySite・displayApp =
 * 「画面を出す」）／機能（相手ペアごとのオンオフ）。
 * 表示と機能は連動確認の対象: 画面を出すのに機能が全部オフなら、
 * 管理画面は「チャットがオンになりますが良いですか」の確認を出し、
 * OK で機能も同時にオンにする（UI 側の振る舞い。ここは値の保持だけ）。
 */
export interface SiteChatSettings {
  /** マスター: チャット全体のオン／オフ */
  enabled: boolean;
  /** 特設サイト（本家）にチャットの入口・画面を出す */
  displaySite: boolean;
  /** 参拝者アプリにチャットボタンを出す */
  displayApp: boolean;
  /** 客↔主催者（問い合わせチャット） */
  inquiryEnabled: boolean;
  /** サイト全体のオープンチャット */
  openEnabled: boolean;
  /** 客↔出店者（出店者ページの問い合わせチャット）の出し方 */
  shopMode: ShopChatMode;
  /** 有料時の金額（円・税別。シーズン一括）。paid のときだけ意味を持つ */
  shopChatPrice: number | null;
  /** 出店者ページのオープンチャット */
  shopOpenEnabled: boolean;
  /** 出店者↔主催者（専用チャット） */
  organizerShopEnabled: boolean;
  /** 主催者の AI による自動返信を許可する（AI編集キー経由） */
  aiAutoReply: boolean;
  /**
   * 主催者の「ひとこと」（LINE のステータスメッセージ相当）。
   * チャットのトーク一覧で主催者の行に出す。主催者が管理画面の
   * チャット設定で書く。未設定（旧ドキュメント）は空文字。
   */
  organizerComment: string;
  /**
   * 主催者のチャットアイコン画像 URL。チャットで主催者の発言や
   * トーク一覧の主催者の行に相手へ出す。主催者がチャット画面で
   * 設定する。未設定（旧ドキュメント）は null で、表示側は
   * 既定の絵文字（⛩️）に倒す。
   */
  organizerIconUrl: string | null;
}

/** 主催者のひとことの最大文字数（トーク一覧の1行に収まる長さ）。 */
export const MAX_ORGANIZER_COMMENT_LENGTH = 60;

/**
 * ひとことの保存時検証（純粋関数）。前後の空白と改行を除き、
 * 上限を超えたらエラー。未指定は空文字。
 */
export function normalizeOrganizerComment(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') {
    throw new Error('ひとことの形式が不正です');
  }
  const comment = input.trim().replace(/\s*\n\s*/g, ' ');
  if (comment.length > MAX_ORGANIZER_COMMENT_LENGTH) {
    throw new Error(
      `ひとことは${MAX_ORGANIZER_COMMENT_LENGTH}文字以内で入力してください`,
    );
  }
  return comment;
}

/** 読み取り用: ひとこと。壊れた値は空文字に倒す。 */
export function parseOrganizerComment(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .replace(/\s*\n\s*/g, ' ')
    .slice(0, MAX_ORGANIZER_COMMENT_LENGTH);
}

/**
 * 保存時検証: 主催者のチャットアイコン画像 URL（任意）。
 * 未指定・空は「アイコンなし」（null）。値がある場合はチャット画像と
 * 同じ規則（https の文字列・長さ上限）で検証する。
 */
export function normalizeOrganizerIconUrl(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('アイコン画像の形式が不正です');
  }
  const url = input.trim();
  if (!url) return null;
  if (!url.startsWith('https://') || url.length > 2048) {
    throw new Error('アイコン画像の形式が不正です');
  }
  return url;
}

/** 読み取り用: 主催者のチャットアイコン画像 URL。壊れた値は null に倒す。 */
export function parseOrganizerIconUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (!value.startsWith('https://') || value.length > 2048) return null;
  return value;
}

/** 有料チャットの金額の下限・上限（円）。店舗課金の金額範囲に合わせる。 */
export const MIN_SHOP_CHAT_PRICE = 50;
export const MAX_SHOP_CHAT_PRICE = 1_000_000;

/** チャット設定の初期値（全オフ）。 */
export function emptySiteChatSettings(): SiteChatSettings {
  return {
    enabled: false,
    displaySite: false,
    displayApp: false,
    inquiryEnabled: false,
    openEnabled: false,
    shopMode: 'off',
    shopChatPrice: null,
    shopOpenEnabled: false,
    organizerShopEnabled: false,
    aiAutoReply: false,
    organizerComment: '',
    organizerIconUrl: null,
  };
}

const SHOP_CHAT_MODES: readonly ShopChatMode[] = ['off', 'free', 'paid'];

function normalizeShopChatPrice(input: unknown): number | null {
  if (input === undefined || input === null) return null;
  if (
    typeof input !== 'number' ||
    !Number.isInteger(input) ||
    input < MIN_SHOP_CHAT_PRICE ||
    input > MAX_SHOP_CHAT_PRICE
  ) {
    throw new Error(
      `チャットの金額は${MIN_SHOP_CHAT_PRICE}円〜${MAX_SHOP_CHAT_PRICE}円の整数で指定してください`,
    );
  }
  return input;
}

function parseShopChatPrice(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_SHOP_CHAT_PRICE &&
    value <= MAX_SHOP_CHAT_PRICE
    ? value
    : null;
}

/** 保存時検証: チャット設定。paid のときは金額が必須。 */
export function normalizeSiteChatSettings(input: unknown): SiteChatSettings {
  if (input === undefined || input === null) return emptySiteChatSettings();
  const record = asRecord(input);
  if (!record) throw new Error('チャット設定の形式が不正です');
  const bool = (value: unknown, label: string): boolean => {
    if (value === undefined || value === null) return false;
    if (typeof value !== 'boolean') {
      throw new Error(`${label}の形式が不正です`);
    }
    return value;
  };
  const shopMode = record.shopMode ?? 'off';
  if (!SHOP_CHAT_MODES.includes(shopMode as ShopChatMode)) {
    throw new Error('出店者チャットの設定が不正です');
  }
  const shopChatPrice = normalizeShopChatPrice(record.shopChatPrice);
  if (shopMode === 'paid' && shopChatPrice === null) {
    throw new Error('有料チャットの金額を入力してください');
  }
  return {
    enabled: bool(record.enabled, 'チャットのオンオフ'),
    displaySite: bool(record.displaySite, '特設サイト表示'),
    displayApp: bool(record.displayApp, 'アプリ表示'),
    inquiryEnabled: bool(record.inquiryEnabled, '問い合わせチャット'),
    openEnabled: bool(record.openEnabled, 'オープンチャット'),
    shopMode: shopMode as ShopChatMode,
    shopChatPrice,
    shopOpenEnabled: bool(record.shopOpenEnabled, '出店者オープンチャット'),
    organizerShopEnabled: bool(
      record.organizerShopEnabled,
      '出店者とのチャット',
    ),
    aiAutoReply: bool(record.aiAutoReply, 'AI自動返信'),
    organizerComment: normalizeOrganizerComment(record.organizerComment),
    organizerIconUrl: normalizeOrganizerIconUrl(record.organizerIconUrl),
  };
}

/** 読み取り用: チャット設定。壊れた値は既定（オフ側）に倒す。 */
export function parseSiteChatSettings(value: unknown): SiteChatSettings {
  const record = asRecord(value);
  if (!record) return emptySiteChatSettings();
  const shopMode = SHOP_CHAT_MODES.includes(record.shopMode as ShopChatMode)
    ? (record.shopMode as ShopChatMode)
    : 'off';
  return {
    enabled: record.enabled === true,
    displaySite: record.displaySite === true,
    displayApp: record.displayApp === true,
    inquiryEnabled: record.inquiryEnabled === true,
    openEnabled: record.openEnabled === true,
    shopMode,
    shopChatPrice: parseShopChatPrice(record.shopChatPrice),
    shopOpenEnabled: record.shopOpenEnabled === true,
    organizerShopEnabled: record.organizerShopEnabled === true,
    aiAutoReply: record.aiAutoReply === true,
    organizerComment: parseOrganizerComment(record.organizerComment),
    organizerIconUrl: parseOrganizerIconUrl(record.organizerIconUrl),
  };
}

/** 機能（相手ペア・ルーム）のどれかがオンかどうか。 */
export function chatAnyFunctionOn(chat: SiteChatSettings): boolean {
  return (
    chat.inquiryEnabled ||
    chat.openEnabled ||
    chat.shopMode !== 'off' ||
    chat.shopOpenEnabled ||
    chat.organizerShopEnabled
  );
}

/** 特設サイトにチャットの入口を出せる状態か（マスター＋表示＋機能）。 */
export function siteChatVisible(chat: SiteChatSettings): boolean {
  return chat.enabled && chat.displaySite && chatAnyFunctionOn(chat);
}

/** 参拝者アプリにチャットボタンを出せる状態か（マスター＋表示＋機能）。 */
export function appChatVisible(chat: SiteChatSettings): boolean {
  return chat.enabled && chat.displayApp && chatAnyFunctionOn(chat);
}
