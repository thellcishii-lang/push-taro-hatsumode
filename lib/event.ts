// lib/event.ts
// Push-taro 初詣 のイベント設定モデル（純粋な型・定数・判定ロジックのみ）。
// Firestore への読み書きは lib/event-store.ts に分離する。
//
// 設計原則（干渉しない・波及しない）:
// - イベントごとにデータ名前空間を分ける（events/{eventId} 配下で完結）。
// - リセット等の定期処理は「固定時刻の一括 cron」にせず、
//   15分間隔のスケジューラがイベント単独で拾って実行する前提の判定関数を用意する。

import type { Locale } from './i18n';
import type { SiteSettings } from './event-site';

/** 日次リセットの方式。イベントごとに選択する。 */
export type EventResetMode =
  /** 方式A: 購読も端末情報も毎日消去する（単日イベント向け） */
  | 'full-daily'
  /** 方式B: 毎日リセットするのは購読のみ。端末情報と取得・消込記録は期間中保持し、終了時に消去する */
  | 'keep-phones'
  /** リセットしない: 日次リセットを行わない。登録・クーポン記録は期間中ずっと保持し、終了時に全て消去する */
  | 'none';

export type EventStatus = 'draft' | 'live' | 'ended';

/**
 * 主催者リンク（最大3件）。参拝者画面にタイトル付きカードで表示される。
 * イベントドキュメントの links フィールドに配列で持つ。
 * タイトルは主催者が書いた原文のまま表示する（案内PDFのタイトルと同じ扱い、
 * 自動翻訳しない）。
 */
export interface EventLink {
  title: string;
  url: string;
}

/** ガチャの等位の最大値（1等〜10等まで設定できる）。 */
export const MAX_GACHA_RANK = 10;

/**
 * ガチャの等位設定（1等〜10等、主催者が自由に設定する）。
 * イベントドキュメントの gachaPrizes フィールドに配列で持つ。
 * - probability: 当選確率（整数%）。全等位の合計は100以下で、
 *   満たない分はハズレになる。
 * - stock: その等位の当選本数の上限（イベント全体）。null は無制限。
 * - 景品名が空か確率0の等位は無効（抽選対象にならない）。
 */
export interface GachaPrize {
  /** 等位（1〜10） */
  rank: number;
  /** 景品名（主催者が書いた原文のまま表示する。自動翻訳しない） */
  name: string;
  /** 当選確率（整数%、0〜100） */
  probability: number;
  /** 当選本数の上限。null は無制限 */
  stock: number | null;
}

export interface EventConfig {
  id: string;
  /** イベント名（例: 神社名・行事名） */
  name: string;
  /** 主催者の Firebase Auth uid */
  ownerUid: string;
  /** 開催開始日（JST, 'YYYY-MM-DD'） */
  startDate: string;
  /** 開催終了日（JST, 'YYYY-MM-DD'）。この日を過ぎたら終了処理（登録情報消去）の対象 */
  endDate: string;
  /**
   * 終了日が「未定」かどうか。未定の場合、endDate にはシーズン終了日
   * （1月31日。seasonEndDateFor で算出）が入っており、判定はその日付で
   * 行い、表示上は「未定」として扱う。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は false に倒す。
   */
  endDateUndecided: boolean;
  resetMode: EventResetMode;
  /** リセット時刻（JST, 'HH:MM'）。イベントごとに変更可能 */
  resetTime: string;
  /** 契約枠（料金段階）の登録者数。データとして保持するだけで、登録可否には使わない（初詣は登録上限なし） */
  subscriberCap: number;
  /** イベントのデフォルト言語（主催者が設定）。個人の言語選択がこれを上書きする */
  defaultLocale: Locale;
  /**
   * 入場用QRの取り込みを有効にするか（主催者が設定。既定オフ）。
   * オンにすると、参拝者が主催者側の既存システム（事前登録・チケット等）から
   * 受け取った入場用QRを自分の画面で読み込んで購読者レコードに保存し、
   * 入場時に表示できる。オフの間は参拝者画面に何も出ず、保存もできない。
   */
  admissionQrEnabled: boolean;
  /**
   * おみくじを使うかどうか（主催者が設定。既定オン）。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は true に倒す
   * （従来どおりおみくじが出る）。
   */
  omikujiEnabled: boolean;
  /**
   * 年始プッシュ（1月1日0時台に登録者全員へ挨拶を自動送信）を使うかどうか
   * （主催者が設定。既定オン）。導入前に作られたイベントには項目自体が
   * 無いため、読み取り時は true に倒す。
   */
  newYearPushEnabled: boolean;
  /** 年始プッシュを最後に送った年（JST）。二重送信防止の記録。 */
  newYearPushSentYear?: number;
  /**
   * ガチャを使うかどうか（主催者が設定。既定オフ）。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は false に倒す。
   */
  gachaEnabled: boolean;
  /**
   * ガチャの等位設定（1等〜10等）。gachaEnabled がオンでも、設定が
   * 無い等位は抽選対象にならない。導入前に作られたイベントには項目自体が
   * 無いため、読み取り時は空配列に倒す。
   */
  gachaPrizes: GachaPrize[];
  /**
   * 主催者リンク（最大 MAX_EVENT_LINKS 件）。設定画面で登録し、参拝者画面に
   * タイトル付きで表示する（案内PDFと同じく登録前でも見える位置）。
   * 未登録なら空配列で、参拝者画面には何も出ない。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は空配列に倒す。
   */
  links: EventLink[];
  /**
   * 広告枠（広告ページ）を有効にするか。主催者が設定画面で設定する。
   * 既定オフ。オンの間、出店者・広告主は adsPrice の料金（0 なら無料）を
   * 払って広告を出せ、主催者の承認と入金確認を経て最大 adsSlots 件まで
   * 公開ページに掲載される（実体は lib/event-ads.ts。町おこしの広告と
   * 同じ pending/live 方式）。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * オフに倒す。
   */
  adsEnabled: boolean;
  /**
   * 広告の掲載枠数（1〜MAX_AD_SLOTS の整数）。公開一覧に同時に載せられる
   * 広告の上限。承認が早い順にこの件数まで載せる。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * DEFAULT_AD_SLOTS に倒す。
   */
  adsSlots: number;
  /**
   * 広告の料金（円・1枠あたり）。未設定は null。設定する場合は
   * ADS_PRICE_MIN〜ADS_PRICE_MAX の整数。0 は「無料」: 課金は発生せず、
   * 主催者の承認だけで掲載される。有料の間は主催者の入金確認が必要。
   */
  adsPrice: number | null;
  /**
   * 特設サイトに広告主応募フォーム（「広告掲載について」ボタン）を
   * 出すかどうか。主催者が広告管理画面で切り替える。既定オフ。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * オフに倒す。
   */
  adsApplicationEnabled: boolean;
  /**
   * ホーム画面アイコンの画像 URL（主催者が設定画面で設定する）。
   * 参拝者がこのイベントのページをスマホのホーム画面に追加したときに
   * 出るアイコン。未設定は null で、その場合は全イベント共通の既定
   * アイコン（/icon-192x192.png 等）になる。manifest
   * （app/api/manifest/event/[eventId]）と apple-touch-icon
   * （参拝者画面が差し込む）がこの URL を指す。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * null（未設定）に倒す。
   */
  appIconUrl: string | null;
  /**
   * 参拝者トップの表示名（主催者が設定画面で設定する）。参拝者画面の
   * 帯に出る名前で、未設定は null、その場合はイベント名が出る。
   * 翻訳はせず、設定した文句をそのまま出す。長さ上限は
   * MAX_BAND_DISPLAY_NAME_LENGTH。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * null（未設定）に倒す。
   */
  bandDisplayName: string | null;
  /**
   * 特設サイト（本家 push-taro.com 上の公開ページ）を有効にするか。
   * 契約・プロビジョニング側が立てるフラグで、既定オフ。オンの間だけ
   * 本家が公開 API 経由でサイトを描ける（実体は lib/event-site.ts）。
   * 導入前に作られたイベントには項目自体が無いため、読み取り時は
   * オフに倒す。
   */
  siteEnabled: boolean;
  /**
   * 特設サイトの表示設定一式（トップ画像・説明ブロック・告知・お題・
   * 地図）。検証・正規化は lib/event-site.ts、読み書きは
   * lib/event-store.ts。導入前に作られたイベントには項目自体が無い
   * ため、読み取り時は既定値（空）に倒す。
   */
  siteSettings: SiteSettings;
  /**
   * クーポン上限（イベント全体の件数）。購読者上限と同じく契約枠の軸なので、
   * 変更は運営側のみ。既定は MAX_COUPONS_PER_EVENT。
   */
  couponCap: number;
  /**
   * クーポンの仕組み全体の設定（全体オンオフと、お店からの投稿方式）。
   * 検証・正規化は本ファイルの parseCouponSettings /
   * normalizeCouponSettings。導入前に作られたイベントには項目自体が
   * 無いため、読み取り時は既定（有効・そのまま公開）に倒す。
   */
  couponSettings: CouponSettings;
  /**
   * 最終レポートの運営用バックアップ保持日数（契約ごとに設定）。
   * バックアップは削除対象の外に置き、期限を過ぎたら自動消去する。
   */
  backupRetentionDays: number;
  status: EventStatus;
  /** 最後に日次リセットを実行した JST 日付（'YYYY-MM-DD'）。未実施なら null */
  lastResetDate: string | null;
  /**
   * 主催者が手動終了を受け付けた時刻（ISO文字列）。設定されると、次回の
   * スケジューラ実行で終了処理（集計→消去）が日付に関係なく走る。
   * 未受付なら null。
   */
  manualEndAt: string | null;
  /** 終了処理（登録情報消去まで）を完了したかどうか */
  finalizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** events/{eventId} 配下のサブコレクション名 */
export const EVENT_SUBCOLLECTIONS = {
  /** プッシュ購読（端末ごとの購読情報） */
  subscribers: 'subscribers',
  /** 端末キー本人確認レコード（端末の識別子を含む。電話番号は持たない） */
  members: 'members',
  /** クーポン取得記録（端末キーに紐づく） */
  claims: 'claims',
  /** クーポン消込記録（端末キーに紐づく） */
  redemptions: 'redemptions',
} as const;

export type EventSubcollection =
  (typeof EVENT_SUBCOLLECTIONS)[keyof typeof EVENT_SUBCOLLECTIONS];

export const DEFAULT_SUBSCRIBER_CAP = 50_000;
export const MAX_COUPONS_PER_EVENT = 100;
/**
 * 1主催者が同時に仕込めるイベント数の上限（下書き＋開催中）。
 * 会場日程が重なる運用（例: 月-水／水-金／週末）を想定した製品ルール。
 * 終了したイベントは数えない。
 */
export const MAX_CONCURRENT_EVENTS = 3;
export const MAX_INFO_PDFS = 5;
export const MAX_EVENT_LINKS = 3;
export const DEFAULT_RESET_TIME = '00:00';
export const DEFAULT_BACKUP_RETENTION_DAYS = 30;
export const DEFAULT_RESET_MODE: EventResetMode = 'full-daily';

/** 新規イベントの入力。省略項目は既定値で補完する。 */
export interface CreateEventInput {
  name: string;
  ownerUid: string;
  startDate: string;
  endDate: string;
  /**
   * 終了日を「未定」にするかどうか。未定なら endDate の値は使わず、
   * シーズン終了日（seasonEndDateFor）で置き換えて保存する。
   */
  endDateUndecided?: boolean;
  /** 作成時の状態。未指定は下書き。'ended' は作成時には指定できない。 */
  status?: 'draft' | 'live';
  resetMode?: EventResetMode;
  resetTime?: string;
  subscriberCap?: number;
  defaultLocale?: Locale;
  admissionQrEnabled?: boolean;
  omikujiEnabled?: boolean;
  newYearPushEnabled?: boolean;
  gachaEnabled?: boolean;
  gachaPrizes?: GachaPrize[];
  links?: EventLink[];
  adsEnabled?: boolean;
  adsSlots?: number;
  adsPrice?: number | null;
  adsApplicationEnabled?: boolean;
  appIconUrl?: string | null;
  bandDisplayName?: string | null;
  siteEnabled?: boolean;
  siteSettings?: SiteSettings;
  couponCap?: number;
  couponSettings?: CouponSettings;
  backupRetentionDays?: number;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** Date を JST の 'YYYY-MM-DD' に変換する（coupon-day.ts の couponDay と同じ方式）。 */
/** 購読者の言語別 FCM トピック名。配信は言語ごとにこのトピックへ送る。 */
export function localeTopic(eventId: string, locale: Locale): string {
  return `event_${eventId}_users_${locale}`;
}

export function jstDateString(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Date を JST の 'HH:MM' に変換する。 */
export function jstTimeString(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(11, 16);
}

/** 'HH:MM' 形式かどうかの簡易バリデーション（00:00〜23:59）。 */
export function isValidResetTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** https の URL かどうか。 */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function readLinkFields(item: unknown): { title: string; url: string } | null {
  if (!item || typeof item !== 'object') return null;
  const raw = item as { title?: unknown; url?: unknown };
  return {
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    url: typeof raw.url === 'string' ? raw.url.trim() : '',
  };
}

/**
 * 主催者リンクの入力を検証して正規化する（書き込み用。不正なら throw）。
 * - タイトルと URL はセット: 片方だけの枠はエラー
 * - 両方空の枠は未指定として読み飛ばす（設定画面の空枠がこれに当たる）
 * - URL は https のみ許可
 * - 実質の件数は最大 MAX_EVENT_LINKS 件
 */
export function normalizeEventLinks(input: unknown): EventLink[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('リンクの形式が不正です');
  const links: EventLink[] = [];
  for (const item of input) {
    const fields = readLinkFields(item);
    if (!fields) throw new Error('リンクの形式が不正です');
    if (!fields.title && !fields.url) continue;
    if (!fields.title || !fields.url) {
      throw new Error('リンクのタイトルとURLは両方入力してください');
    }
    if (!isHttpsUrl(fields.url)) {
      throw new Error('リンクのURLは https:// で始まる必要があります');
    }
    links.push(fields);
  }
  if (links.length > MAX_EVENT_LINKS) {
    throw new Error(`リンクは最大${MAX_EVENT_LINKS}件までです`);
  }
  return links;
}

/**
 * 保存済みの主催者リンクを防御的に読む（読み取り用。throw しない）。
 * 項目が無い旧イベントは空配列。不正な要素は落とし、上限で切り詰める。
 */
export function parseEventLinks(value: unknown): EventLink[] {
  if (!Array.isArray(value)) return [];
  const links: EventLink[] = [];
  for (const item of value) {
    const fields = readLinkFields(item);
    if (fields && fields.title && fields.url && isHttpsUrl(fields.url)) {
      links.push(fields);
      if (links.length >= MAX_EVENT_LINKS) break;
    }
  }
  return links;
}

/** ホーム画面アイコン画像 URL の長さ上限（チャットのアイコン URL と同じ値）。 */
export const MAX_APP_ICON_URL_LENGTH = 2048;

/**
 * 保存済みのホーム画面アイコン URL を防御的に読む（読み取り用。
 * throw しない）。未設定・項目が無い旧イベント・不正な値は
 * null（未設定＝既定アイコン）に倒す。
 */
export function parseAppIconUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (!url || !isHttpsUrl(url) || url.length > MAX_APP_ICON_URL_LENGTH) {
    return null;
  }
  return url;
}

/**
 * ホーム画面アイコン URL の入力を検証して正規化する（書き込み用）。
 * 未指定・null・空文字は null（未設定＝既定アイコンに戻す）。
 * https 以外や長すぎる URL は throw。
 */
export function normalizeAppIconUrl(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('アイコン画像のURL形式が不正です');
  }
  const url = input.trim();
  if (!url) return null;
  if (!isHttpsUrl(url) || url.length > MAX_APP_ICON_URL_LENGTH) {
    throw new Error('アイコン画像のURLが不正です');
  }
  return url;
}

/** 参拝者トップの表示名の長さ上限（文字数）。短い1行を想定する。 */
export const MAX_BAND_DISPLAY_NAME_LENGTH = 60;

/** 表示名を1行に整える（改行は空白に寄せる）。 */
function toBandDisplayNameLine(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/**
 * 保存済みの表示名を防御的に読む（読み取り用。throw しない）。
 * 未設定・項目が無い旧イベント・空・長さ上限を超える値は
 * null（未設定＝帯にはイベント名が出る）に倒す。
 */
export function parseBandDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = toBandDisplayNameLine(value);
  if (!name || name.length > MAX_BAND_DISPLAY_NAME_LENGTH) return null;
  return name;
}

/**
 * 表示名の入力を検証して正規化する（書き込み用）。
 * 未指定・null・空文字は null（未設定＝イベント名表示に戻す）。
 * 文字列以外と長さ上限を超える名前は throw。
 */
export function normalizeBandDisplayName(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error('表示名の形式が不正です');
  }
  const name = toBandDisplayNameLine(input);
  if (!name) return null;
  if (name.length > MAX_BAND_DISPLAY_NAME_LENGTH) {
    throw new Error(
      `表示名は${MAX_BAND_DISPLAY_NAME_LENGTH}文字以内で入力してください`,
    );
  }
  return name;
}

/** 広告の掲載枠数の上限。 */
export const MAX_AD_SLOTS = 50;
/** 広告の掲載枠数の既定値（主催者が未設定のイベント）。 */
export const DEFAULT_AD_SLOTS = 5;

/** 広告 ON/OFF を防御的に読む（読み取り用）。true のみ有効。 */
export function parseAdsEnabled(value: unknown): boolean {
  return value === true;
}

/**
 * 広告 ON/OFF の入力を検証して正規化する（書き込み用）。
 * 未指定はオフ。それ以外の型は throw。
 */
export function normalizeAdsEnabled(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input !== 'boolean') {
    throw new Error('広告の設定形式が不正です');
  }
  return input;
}

/** 広告主応募フォーム ON/OFF を防御的に読む（読み取り用）。true のみ有効。 */
export function parseAdsApplicationEnabled(value: unknown): boolean {
  return value === true;
}

/**
 * 広告主応募フォーム ON/OFF の入力を検証して正規化する（書き込み用）。
 * 未指定はオフ。それ以外の型は throw。
 */
export function normalizeAdsApplicationEnabled(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input !== 'boolean') {
    throw new Error('広告主応募フォームの設定形式が不正です');
  }
  return input;
}

/** 広告の掲載枠数として有効な値かどうか（1〜MAX_AD_SLOTS の整数）。 */
export function isValidAdsSlots(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_AD_SLOTS
  );
}

/**
 * 保存済みの掲載枠数を防御的に読む（読み取り用。throw しない）。
 * 項目が無い旧イベントや不正な値は DEFAULT_AD_SLOTS に倒す。
 */
export function parseAdsSlots(value: unknown): number {
  return isValidAdsSlots(value) ? (value as number) : DEFAULT_AD_SLOTS;
}

/**
 * 広告の掲載枠数の入力を検証して正規化する（書き込み用。不正なら throw）。
 * 未指定は既定値。
 */
export function normalizeAdsSlots(input: unknown): number {
  if (input === undefined || input === null) return DEFAULT_AD_SLOTS;
  if (!isValidAdsSlots(input)) {
    throw new Error(
      `広告の枠数は1から${MAX_AD_SLOTS}の整数で指定してください`,
    );
  }
  return input as number;
}

/** 広告の料金の下限・上限（円）。0 は無料（承認のみで掲載）。 */
export const ADS_PRICE_MIN = 0;
export const ADS_PRICE_MAX = 1_000_000;

/** 広告の料金として有効な値かどうか（0〜1,000,000 の整数）。 */
export function isValidAdsPrice(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= ADS_PRICE_MIN &&
    value <= ADS_PRICE_MAX
  );
}

/**
 * 保存済みの広告料金を防御的に読む（読み取り用。throw しない）。
 * 未設定・不正な値は null（未設定）に倒す。0（無料）はそのまま 0。
 */
export function parseAdsPrice(value: unknown): number | null {
  return isValidAdsPrice(value) ? (value as number) : null;
}

/**
 * 広告料金の入力を検証して正規化する（書き込み用。不正なら throw）。
 * 未指定・null は未設定（null）として扱う。0 は無料として有効。
 */
export function normalizeAdsPrice(input: unknown): number | null {
  if (input === undefined || input === null) return null;
  if (!isValidAdsPrice(input)) {
    throw new Error(
      `広告の料金は${ADS_PRICE_MIN}円から${ADS_PRICE_MAX}円の整数で指定してください`,
    );
  }
  return input as number;
}

/**
 * お店（出店者）からのクーポン投稿の方式。
 * - 'immediate': 認証オフ。お店が出したらそのまま公開される。
 * - 'approval': 認証オン。主催者が認証するまで公開されない（認証待ち）。
 * - 'paid': 課金。クーポン課金の対象になっているお店だけが出せて、
 *   投稿には主催者の認証も要る（認証待ちになる）。
 */
export type CouponPostingMode = 'immediate' | 'approval' | 'paid';

/**
 * クーポンの仕組み全体の設定（イベントドキュメントの couponSettings 項目）。
 * - enabled: 仕組み全体のオンオフ。オフの間はお店からクーポンを出せない
 *   （公開済みのクーポンはそのまま。主催者の作成も止めない）。
 * - mode: お店からの投稿の方式（CouponPostingMode）。
 * 導入前に作られたイベントには項目自体が無いため、読み取り時は
 * 既定（enabled: true / mode: 'immediate' = 従来どおり）に倒す。
 */
export interface CouponSettings {
  enabled: boolean;
  mode: CouponPostingMode;
}

/** クーポン設定の既定値（導入前のイベントの従来動作）。 */
export const DEFAULT_COUPON_SETTINGS: CouponSettings = {
  enabled: true,
  mode: 'immediate',
};

const COUPON_POSTING_MODES: readonly CouponPostingMode[] = [
  'immediate',
  'approval',
  'paid',
];

function isCouponPostingMode(value: unknown): value is CouponPostingMode {
  return (
    typeof value === 'string' &&
    (COUPON_POSTING_MODES as readonly string[]).includes(value)
  );
}

/**
 * 保存済みのクーポン設定を防御的に読む（読み取り用。throw しない）。
 * 項目が無い旧イベントや不正な値は既定（有効・そのまま公開）に倒す。
 * enabled は明示的に false のときだけオフとして読む。
 */
export function parseCouponSettings(value: unknown): CouponSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_COUPON_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    enabled: record.enabled !== false,
    mode: isCouponPostingMode(record.mode)
      ? record.mode
      : DEFAULT_COUPON_SETTINGS.mode,
  };
}

/**
 * クーポン設定の入力を検証して正規化する（書き込み用。不正なら throw）。
 * 未指定・null は既定値。enabled は真偽値必須、mode は3方式のいずれか。
 */
export function normalizeCouponSettings(input: unknown): CouponSettings {
  if (input === undefined || input === null) {
    return { ...DEFAULT_COUPON_SETTINGS };
  }
  if (typeof input !== 'object') {
    throw new Error('クーポン設定の形式が不正です');
  }
  const record = input as Record<string, unknown>;
  const enabled = record.enabled === undefined ? true : record.enabled;
  if (typeof enabled !== 'boolean') {
    throw new Error('クーポン設定の形式が不正です');
  }
  const mode = record.mode === undefined ? 'immediate' : record.mode;
  if (!isCouponPostingMode(mode)) {
    throw new Error('クーポンの投稿方式が不正です');
  }
  return { enabled, mode };
}

function readGachaPrizeFields(
  item: unknown,
): { rank: unknown; name: string; probability: unknown; stock: unknown } | null {
  if (!item || typeof item !== 'object') return null;
  const raw = item as {
    rank?: unknown;
    name?: unknown;
    probability?: unknown;
    stock?: unknown;
  };
  return {
    rank: raw.rank,
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    probability: raw.probability,
    stock: raw.stock,
  };
}

/**
 * ガチャ等位設定の入力を検証して正規化する（書き込み用。不正なら throw）。
 * - 等位は 1〜MAX_GACHA_RANK の整数で、重複はエラー
 * - 確率は 0〜100 の整数。当選本数（stock）は null（無制限）か 0 以上の整数
 * - 確率が 0 より大きい等位には景品名が必須（当選しても景品が表示できないため）
 * - 全等位の確率の合計は 100 以下（満たない分はハズレ）
 * - 景品名が空・確率0・本数未指定の「空の枠」は未指定として読み飛ばす
 *   （設定画面の空行がこれに当たる）
 * 戻り値は等位の昇順に並べる。
 */
export function normalizeGachaPrizes(input: unknown): GachaPrize[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('ガチャ設定の形式が不正です');
  const prizes: GachaPrize[] = [];
  const seenRanks = new Set<number>();
  for (const item of input) {
    const fields = readGachaPrizeFields(item);
    if (!fields) throw new Error('ガチャ設定の形式が不正です');
    const { rank, name, probability, stock } = fields;
    if (
      typeof rank !== 'number' ||
      !Number.isInteger(rank) ||
      rank < 1 ||
      rank > MAX_GACHA_RANK
    ) {
      throw new Error(`ガチャの等位は1〜${MAX_GACHA_RANK}で指定してください`);
    }
    if (
      probability !== undefined &&
      probability !== null &&
      (typeof probability !== 'number' ||
        !Number.isInteger(probability) ||
        probability < 0 ||
        probability > 100)
    ) {
      throw new Error('ガチャの当選確率は0〜100の整数で指定してください');
    }
    if (
      stock !== undefined &&
      stock !== null &&
      (typeof stock !== 'number' || !Number.isInteger(stock) || stock < 0)
    ) {
      throw new Error('ガチャの当選本数は0以上の整数か、無制限で指定してください');
    }
    const normalizedProbability =
      typeof probability === 'number' ? probability : 0;
    const normalizedStock = typeof stock === 'number' ? stock : null;
    // 空の枠（設定画面の未入力行）は読み飛ばす
    if (!name && normalizedProbability === 0 && normalizedStock === null) {
      continue;
    }
    if (seenRanks.has(rank)) {
      throw new Error('ガチャの等位が重複しています');
    }
    seenRanks.add(rank);
    if (normalizedProbability > 0 && !name) {
      throw new Error(`${rank}等の景品名を入力してください`);
    }
    prizes.push({
      rank,
      name,
      probability: normalizedProbability,
      stock: normalizedStock,
    });
  }
  const total = prizes.reduce((sum, prize) => sum + prize.probability, 0);
  if (total > 100) {
    throw new Error('ガチャの当選確率の合計は100%以内にしてください');
  }
  return prizes.sort((a, b) => a.rank - b.rank);
}

/**
 * 保存済みのガチャ等位設定を防御的に読む（読み取り用。throw しない）。
 * 項目が無い旧イベントは空配列。不正な要素は落とし、等位の昇順に並べる。
 */
export function parseGachaPrizes(value: unknown): GachaPrize[] {
  if (!Array.isArray(value)) return [];
  const prizes: GachaPrize[] = [];
  const seenRanks = new Set<number>();
  for (const item of value) {
    const fields = readGachaPrizeFields(item);
    if (!fields) continue;
    const { rank, name, probability, stock } = fields;
    if (
      typeof rank !== 'number' ||
      !Number.isInteger(rank) ||
      rank < 1 ||
      rank > MAX_GACHA_RANK ||
      seenRanks.has(rank)
    ) {
      continue;
    }
    if (
      typeof probability !== 'number' ||
      !Number.isInteger(probability) ||
      probability < 0 ||
      probability > 100
    ) {
      continue;
    }
    if (
      stock !== null &&
      stock !== undefined &&
      (typeof stock !== 'number' || !Number.isInteger(stock) || stock < 0)
    ) {
      continue;
    }
    seenRanks.add(rank);
    prizes.push({
      rank,
      name,
      probability,
      stock: typeof stock === 'number' ? stock : null,
    });
  }
  return prizes.sort((a, b) => a.rank - b.rank);
}

/**
 * 初詣シーズンの終了日（1月31日）を開始日から決める（純粋関数）。
 * 終了日「未定」のイベントに保存する endDate の算出と、終了日の
 * シーズン上限チェックに使う。
 * - 1月開始 → その年の1月31日
 * - それ以外（2〜12月）→ 翌年の1月31日（シーズンは年をまたぐ。
 *   11月など年内に準備を始めるイベントも、終了は翌年1月末）
 */
export function seasonEndDateFor(startDate: string): string {
  const year = Number(startDate.slice(0, 4));
  const month = Number(startDate.slice(5, 7));
  const endYear = month === 1 ? year : year + 1;
  return `${endYear}-01-31`;
}

/**
 * 年越しリセットの前倒し時刻（JST, 'HH:MM'）。
 * 1月1日分のリセット（12月31日までの蓄積を消すもの）は元日未明ではなく、
 * 12月31日のこの時刻に前倒しして実行する。年越しの参拝客が来る前に一度
 * リセットしておき、この時刻以降の登録を元日分として保持するため。
 */
export const NEW_YEAR_EARLY_RESET_TIME = '21:00';

/**
 * いま実行すべき日次リセットの「対象日付キー」を返す（純粋関数）。
 * 実行すべきでなければ null。isResetDue はこの関数の null 判定であり、
 * 実行側（lib/event-reset.ts）は完了時にこの日付キーを lastResetDate へ書く。
 *
 * スケジューラ（15分間隔）が各イベントについて呼ぶ前提:
 * - 開催中（status が live）で、リセット方式が「リセットしない」以外、
 *   手動終了の受付済みでないこと（手動終了時は終了処理が優先される）
 * - 対象日の分がまだ未実施（lastResetDate が対象日でない）こと
 *
 * 通常は「今日」が対象日。ただし年越しだけ例外で、12月31日の
 * NEW_YEAR_EARLY_RESET_TIME 以降は「翌年の1月1日」が対象日になる
 * （前倒し実行）。前倒しが実行されると lastResetDate が 1月1日になるため
 * 元日当日は二重に走らず、前倒しが走らなかった場合は元日に通常どおり
 * resetTime で実行される（フォールバック）。1月1日分のデータの消去は
 * 1月2日の resetTime に通常分として実行される。
 *
 * 冪等性は lastResetDate で担保する: 途中で失敗しても次の tick で再判定され、
 * 成功済みのイベントは二重にリセットされない。
 */
export function resetDateKeyFor(
  event: Pick<
    EventConfig,
    | 'startDate'
    | 'endDate'
    | 'resetMode'
    | 'resetTime'
    | 'lastResetDate'
    | 'status'
    | 'manualEndAt'
  >,
  now: Date,
): string | null {
  if (event.status !== 'live') return null;
  if (event.resetMode === 'none') return null;
  if (event.manualEndAt) return null;
  const today = jstDateString(now);

  // 年越しの前倒し: 12月31日の前倒し時刻以降は、翌1月1日分を先に実行する。
  // 12月31日分が未実施でも、消去自体は同じ蓄積を消すため前倒し分を優先する
  // （lastResetDate は 1月1日になり、12月31日分は別途走らない）。
  if (
    today.slice(5) === '12-31' &&
    today >= event.startDate &&
    jstTimeString(now) >= NEW_YEAR_EARLY_RESET_TIME
  ) {
    const nextJan1 = `${Number(today.slice(0, 4)) + 1}-01-01`;
    if (nextJan1 <= event.endDate && event.lastResetDate !== nextJan1) {
      return nextJan1;
    }
  }

  // 通常分: 開催期間内の今日が対象日で、設定時刻を過ぎていれば対象。
  if (today < event.startDate || today > event.endDate) return null;
  if (event.lastResetDate === today) return null;
  if (jstTimeString(now) < event.resetTime) return null;
  return today;
}

/** このイベントの日次リセットが実行すべき状態かどうか。 */
export function isResetDue(
  event: Pick<
    EventConfig,
    | 'startDate'
    | 'endDate'
    | 'resetMode'
    | 'resetTime'
    | 'lastResetDate'
    | 'status'
    | 'manualEndAt'
  >,
  now: Date,
): boolean {
  return resetDateKeyFor(event, now) !== null;
}

/**
 * 同時イベント上限のカウント対象かどうか。
 * 終了したイベントは数えない。手動終了を受け付けたイベント
 * （manualEndAt 設定済み）も、終了処理の完了を待たずに数えない
 * （終了を受け付けた時点で主催者は次のイベントを仕込める）。
 */
export function countsTowardConcurrentCap(
  event: Pick<EventConfig, 'status' | 'manualEndAt'>,
): boolean {
  return event.status !== 'ended' && !event.manualEndAt;
}

/** 主催者が現在仕込んでいるイベント数（下書き＋開催中。終了受付済みは除く）。 */
export function countConcurrentEvents(
  events: Pick<EventConfig, 'status' | 'manualEndAt'>[],
): number {
  return events.filter(countsTowardConcurrentCap).length;
}

/** 新しいイベントをもう1つ仕込めるかどうか（同時上限 MAX_CONCURRENT_EVENTS 未満）。 */
export function canCreateAnotherEvent(
  events: Pick<EventConfig, 'status' | 'manualEndAt'>[],
): boolean {
  return countConcurrentEvents(events) < MAX_CONCURRENT_EVENTS;
}

/**
 * 作成時に指定できる状態かどうかを検証し、正規化する（純粋関数・テスト対象）。
 * 未指定（undefined / null）は下書き。'ended' は作成時には選べない
 * （終了はスケジューラの終了処理でのみ遷移する）。
 * それ以外は例外を投げる（呼び出し側で 400 にする）。
 */
export function resolveCreateStatus(value: unknown): 'draft' | 'live' {
  if (value === undefined || value === null || value === 'draft') return 'draft';
  if (value === 'live') return 'live';
  throw new Error('状態の指定が不正です（下書きか開催中を指定してください）');
}

/**
 * 主催者がイベントを削除できるかどうか（純粋関数・テスト対象）。
 * 開催中は削除できない（先に終了させる運用）。削除できるのは
 * 下書きと、終了処理まで済んだ 'ended' のみ。
 */
export function canDeleteEvent(event: Pick<EventConfig, 'status'>): boolean {
  return event.status === 'draft' || event.status === 'ended';
}

/**
 * 契約枠の変更（プロビジョニング更新）を伝播してよいイベントかどうか。
 * 「終わった」イベント = 終了ステータス（'ended'）または終了処理完了
 * （finalizedAt 設定済み）。それ以外（下書き・開催中）は伝播対象で、
 * 終了済みのイベントの枠は履歴として触らない。
 */
export function receivesCapsPropagation(
  event: Pick<EventConfig, 'status' | 'finalizedAt'>,
): boolean {
  return event.status !== 'ended' && !event.finalizedAt;
}

/**
 * 終了処理（登録情報消去）の対象かどうか。
 * 終了日を過ぎていて、まだ finalized されていないイベントが対象。
 * 主催者が手動終了を受け付けたイベントは、日付に関係なく対象になる。
 * リセットより優先される（終了後にリセットは走らない）。
 */
export function isFinalizationDue(
  event: Pick<EventConfig, 'endDate' | 'finalizedAt' | 'manualEndAt'>,
  now: Date,
): boolean {
  if (event.finalizedAt) return false;
  if (event.manualEndAt) return true;
  return jstDateString(now) > event.endDate;
}

export type SubscriberUsageLevel = 'normal' | 'warning' | 'full';

/**
 * 購読者枠の使用状況（イベントカードのインジケーター用）。
 * percent は 0–100 に丸め、level は 90%以上で warning、上限到達で full。
 */
export function subscriberUsage(
  count: number,
  cap: number,
): { percent: number; level: SubscriberUsageLevel } {
  if (cap <= 0) return { percent: 0, level: 'normal' };
  const ratio = count / cap;
  const percent = Math.min(100, Math.round(ratio * 100));
  const level: SubscriberUsageLevel = ratio >= 1 ? 'full' : ratio >= 0.9 ? 'warning' : 'normal';
  return { percent, level };
}
