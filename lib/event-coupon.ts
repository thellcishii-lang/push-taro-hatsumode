// lib/event-coupon.ts
// Push-taro 初詣 のクーポン基盤（events/{eventId} 配下）。
//
// - exhibitors/{exhibitorId}: 出店者（会社）。ログインはイベント専用の
//   アクセスコード方式（lib/exhibitor-access.ts）。ドキュメントにメール
//   アドレスとコードのハッシュ（accessCode フィールド）を持ち、Firebase
//   Auth のアカウントは作らない（Auth は主催者だけ）。
// - coupons/{couponId}: クーポン。必ず所有する出店者（exhibitorId）を持ち、
//   検索・一覧用に出店者名とキーワードを保持する。イベント全体で最大100件。
// - claims/{memberId}_{couponId}: 参拝者の取得記録（端末キー）。
// - redemptions/{claimId}: 消込記録。
//
// 消込の鉄則: 出店者は自社クーポンしか消込できない。この判定は画面ではなく
// サーバー側（evaluateRedemption / redeemClaim）で必ず行う。
// 主催者（イベント所有者）は管理画面側の消込として全クーポンを消込できる。
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import {
  EVENT_SUBCOLLECTIONS,
  MAX_COUPONS_PER_EVENT,
  type CouponSettings,
} from './event';
import { getEvent } from './event-store';
import { normalizeLocale, parseLocalizedTexts, pickLocalizedText, resolveLocale, type Locale } from './i18n';
import { translateText } from './translate';
import { uiText } from './ui-text';
import { parseLpPage, type ExhibitorLpPage } from './event-lp-page';

export type { ExhibitorLpPage } from './event-lp-page';

// exhibitors / coupons はリセット・終了削除の対象外（個人情報を含まない台帳）。
// 削除対象は EVENT_SUBCOLLECTIONS の4つ（subscribers/members/claims/redemptions）。
export const EVENT_EXHIBITORS_COLLECTION = 'exhibitors';
export const EVENT_COUPONS_COLLECTION = 'coupons';

/**
 * 出店者アカウントの種類。
 * - 'shop': 通常の出店者（クーポン発行・消込）。
 * - 'advertiser': 広告主（広告枠の申込専用。クーポンは広告に付ける分だけ）。
 * 導入前に作られたドキュメントには項目自体が無いため、読み取り時は
 * 'shop' に倒す（町おこしの parseExhibitorKind と同じ倒し方）。
 */
export type ExhibitorKind = 'shop' | 'advertiser';

export function parseExhibitorKind(value: unknown): ExhibitorKind {
  return value === 'advertiser' ? 'advertiser' : 'shop';
}

/**
 * ページの形（2026-12-12 広告主で導入、2026-12-21 出店者へ拡大）。
 * - 'basic': ベーシック（今までの素朴な形。既定）。
 * - 'lp': LP風。LPスロット（lib/event-lp-page.ts。キャッチ・メニュー・
 *   価格・店舗情報／魅力・プラン・アクセス・CTA）と部品（ヒーロー画像・
 *   紹介セクション・会社情報・広告・クーポン）の組み合わせで短いLPの
 *   ように作り、表示にも動きを持たせる。自由なHTMLではなく部品の
 *   組み合わせまで。'lp' への切替には必須スロットの充足が要る
 *   （missingLpSlots。API側のゲート）。
 * 本人が自分の画面で選び、連携したAIがこの選択を読んで作り分ける。
 * 未設定（旧ドキュメント）は 'basic' に倒す。
 */
export type AdvertiserPageStyle = 'basic' | 'lp';

export function parseAdvertiserPageStyle(
  value: unknown,
): AdvertiserPageStyle {
  return value === 'lp' ? 'lp' : 'basic';
}

/** 広告主ページの形の入力を検証する（純粋関数・テスト対象）。 */
export function normalizeAdvertiserPageStyle(
  input: unknown,
): AdvertiserPageStyle {
  if (input === 'basic' || input === 'lp') return input;
  throw new Error('ページの形の指定が不正です');
}

/** 出店者ページの紹介文の最大文字数。 */
export const MAX_EXHIBITOR_DESCRIPTION_LENGTH = 300;

/** 出店者の「ひとこと」（チャットのトーク一覧に出す1行）の最大文字数。 */
export const MAX_EXHIBITOR_CHAT_COMMENT_LENGTH = 60;

/** お店ページの紹介セクション（画像＋文章）の最大段数（出店者）。 */
export const MAX_EXHIBITOR_INTRO_SECTIONS = 2;

/** 広告主ページの紹介セクション（画像＋文章）の最大段数（広告主）。 */
export const MAX_ADVERTISER_INTRO_SECTIONS = 3;

/** アカウントの種類ごとの紹介セクション最大段数（出店者2段・広告主3段）。 */
export function maxIntroSectionsForKind(kind: ExhibitorKind): number {
  return kind === 'advertiser'
    ? MAX_ADVERTISER_INTRO_SECTIONS
    : MAX_EXHIBITOR_INTRO_SECTIONS;
}

/**
 * 紹介セクション1段の文章の最大文字数。
 * 紹介文（description）と同じ上限に揃える。
 */
export const MAX_EXHIBITOR_INTRO_TEXT_LENGTH =
  MAX_EXHIBITOR_DESCRIPTION_LENGTH;

/**
 * お店ページのトップ画像の下に出す紹介セクション（画像＋文章）。
 * 特設サイトのトップで説明ページの紹介セクションが並ぶのと同じ考え方で、
 * 出店者は最大2段・広告主は最大3段まで持てる
 * （上限は maxIntroSectionsForKind が正本）。
 */
export interface ExhibitorIntroSection {
  /** セクションの画像（URL 貼り付けのみ）。未設定は null。 */
  imageUrl: string | null;
  /** セクションの文章。未設定は空文字。 */
  text: string;
}

/** 会社概要の最大文字数。 */
export const MAX_COMPANY_OVERVIEW_LENGTH = 1000;
/** 会社URLの最大文字数。 */
export const MAX_COMPANY_URL_LENGTH = 500;
/** 会社メールアドレスの最大文字数。 */
export const MAX_COMPANY_EMAIL_LENGTH = 254;
/** 会社電話番号の最大文字数。 */
export const MAX_COMPANY_PHONE_LENGTH = 20;
/** 会社住所の最大文字数。 */
export const MAX_COMPANY_ADDRESS_LENGTH = 200;

/**
 * 広告主の会社情報（会社概要・住所・URL・メール・電話番号）。
 * 広告主ページにそのまま出す公開情報で、電話番号も広告主ページの
 * 標準の表示項目として公開する（2026-12-07 石井さんの仕様）。
 * 住所は、サイト側の広告ページで地図を出すために公開ペイロードに含める。
 * 未設定（旧ドキュメント含む）は空の会社情報に倒す。
 */
export interface ExhibitorCompany {
  /** 会社概要（自由文）。未設定は空文字。 */
  overview: string;
  /** 会社の住所。未設定は null。 */
  address: string | null;
  /** 会社のウェブサイトURL（https のみ）。未設定は null。 */
  url: string | null;
  /** 問い合わせ用メールアドレス。未設定は null。 */
  email: string | null;
  /** 電話番号。未設定は null。 */
  phone: string | null;
}

export function emptyExhibitorCompany(): ExhibitorCompany {
  return { overview: '', address: null, url: null, email: null, phone: null };
}

/** 保存済みの会社情報を読み取り用に整える（純粋関数・テスト対象。寛容）。 */
export function parseExhibitorCompany(value: unknown): ExhibitorCompany {
  if (!value || typeof value !== 'object') return emptyExhibitorCompany();
  const record = value as Record<string, unknown>;
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
  return {
    overview:
      typeof record.overview === 'string'
        ? record.overview.trim().slice(0, MAX_COMPANY_OVERVIEW_LENGTH)
        : '',
    address: text(record.address, MAX_COMPANY_ADDRESS_LENGTH),
    url: text(record.url, MAX_COMPANY_URL_LENGTH),
    email: text(record.email, MAX_COMPANY_EMAIL_LENGTH),
    phone: text(record.phone, MAX_COMPANY_PHONE_LENGTH),
  };
}

/**
 * 会社情報の入力を検証する（純粋関数・テスト対象。書き込み用で厳密）。
 * URL は https 必須、メールは簡易な形式チェック、電話番号は数字と
 * ハイフン・+・括弧・空白だけを許す。空文字は「未設定」に正規化する。
 */
export function normalizeExhibitorCompanyInput(input: {
  overview?: unknown;
  address?: unknown;
  url?: unknown;
  email?: unknown;
  phone?: unknown;
}): ExhibitorCompany {
  const overview =
    typeof input.overview === 'string' ? input.overview.trim() : '';
  if (overview.length > MAX_COMPANY_OVERVIEW_LENGTH) {
    throw new Error(
      `会社概要は${MAX_COMPANY_OVERVIEW_LENGTH}文字以内で入力してください`,
    );
  }
  let address: string | null = null;
  if (typeof input.address === 'string' && input.address.trim()) {
    const value = input.address.trim();
    if (value.length > MAX_COMPANY_ADDRESS_LENGTH) {
      throw new Error(
        `住所は${MAX_COMPANY_ADDRESS_LENGTH}文字以内で入力してください`,
      );
    }
    address = value;
  }
  let url: string | null = null;
  if (typeof input.url === 'string' && input.url.trim()) {
    const value = input.url.trim();
    if (!value.startsWith('https://')) {
      throw new Error('URLは https:// で始まるものを入力してください');
    }
    if (value.length > MAX_COMPANY_URL_LENGTH) {
      throw new Error(
        `URLは${MAX_COMPANY_URL_LENGTH}文字以内で入力してください`,
      );
    }
    url = value;
  }
  let email: string | null = null;
  if (typeof input.email === 'string' && input.email.trim()) {
    const value = input.email.trim();
    if (
      value.length > MAX_COMPANY_EMAIL_LENGTH ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    ) {
      throw new Error('メールアドレスの形式が不正です');
    }
    email = value;
  }
  let phone: string | null = null;
  if (typeof input.phone === 'string' && input.phone.trim()) {
    const value = input.phone.trim();
    if (value.length > MAX_COMPANY_PHONE_LENGTH || !/^[0-9+\-() ]+$/.test(value)) {
      throw new Error('電話番号の形式が不正です');
    }
    phone = value;
  }
  return { overview, address, url, email, phone };
}

export interface EventExhibitor {
  id: string;
  /** アカウントの種類（出店者／広告主）。旧ドキュメントは 'shop' */
  kind: ExhibitorKind;
  name: string;
  /** 出店者ページに載せる紹介文。未設定（旧ドキュメント）は空文字。 */
  description: string;
  /**
   * チャットのトーク一覧で自店の行に出す「ひとこと」
   * （LINE のステータスメッセージ相当）。出店者本人が消込画面の
   * プロフィールで書く。未設定（旧ドキュメント）は空文字。
   */
  chatComment: string;
  /**
   * チャットで自店の発言やトーク一覧の自店の行に相手へ出す
   * アイコン画像 URL。出店者本人がチャット画面で設定する。
   * 未設定（旧ドキュメント）は null で、表示側は既定の絵文字（🏮）に倒す。
   */
  chatIconUrl: string | null;
  /** 出店者ページの写真（URL 貼り付け／アップロード）。未設定は null。 */
  imageUrl: string | null;
  /**
   * お店ページの紹介セクション（画像＋文章。出店者最大2段・広告主最大3段）。
   * 未設定（旧ドキュメント含む）は空配列。
   */
  introSections: ExhibitorIntroSection[];
  /**
   * 会社情報（会社概要・URL・メール・電話番号）。主に広告主が使い、
   * 広告主ページに公開する。未設定（旧ドキュメント含む）は空の会社情報。
   */
  company: ExhibitorCompany;
  /**
   * ページの形（ベーシック／LP風）。本人が選び、連携したAIが読んで
   * 作り分ける。未設定は 'basic'。LP風は広告主だけでなく出店者も
   * 選べる（2026-12-21 LP風テンプレート）。
   */
  pageStyle: AdvertiserPageStyle;
  /**
   * LP風ページのスロット（キャッチ・メニュー・価格・店舗情報等。
   * lib/event-lp-page.ts）。pageStyle が 'lp' のときに表示へ使う。
   * 未設定（旧ドキュメント含む）は null。
   */
  lpPage: ExhibitorLpPage | null;
  /** 消込ログイン用メールアドレス。旧ドキュメント（Auth 方式時代）は null */
  email: string | null;
  /** アクセスコード（画面表記「パスワード」）が発行済みかどうか。
   * ハッシュ自体は API に出さない。 */
  hasAccessCode: boolean;
  /** 表示言語（個人の選択）。未設定ならイベントのデフォルト言語 */
  lang: Locale;
  /**
   * 出店者課金オプションの未払い確定による掲載停止フラグ。
   * ドキュメントのトップレベル項目 `billingSuspended` で管理する
   * （lib/event-billing.ts が Webhook 経由で立て下げする）。
   * 未設定（undefined）の旧ドキュメントは停止でない扱い。
   * 停止中でも出店者ログイン・取得済みクーポンの消込は止めない。
   * 止まるのは参拝者カタログへの掲載だけ。
   */
  billingSuspended: boolean;
  /**
   * クーポン課金の対象かどうか（投稿方式が「課金」のイベントで、
   * このお店がクーポンを出せるか）。主催者が課金管理画面で
   * 出店者ごとに切り替えるフラグで、ドキュメントのトップレベル項目
   * `couponPaid` で管理する。未設定（旧ドキュメント）は対象外。
   * 投稿方式が課金以外のときは参照されない。
   */
  couponPaid: boolean;
}

/**
 * 保存済みの紹介セクションを読み取り用に整える（純粋関数・テスト対象）。
 * 形式が違うものは落とし、画像も文章も無い段は出さない
 * （特設サイトの紹介セクションと同じ「中身の無い段は出さない」作法）。
 * 段数の上限はアカウントの種類で変わる（出店者2段・広告主3段）。
 * 文章は上限で切る。
 */
export function parseIntroSections(
  value: unknown,
  kind: ExhibitorKind = 'shop',
): ExhibitorIntroSection[] {
  if (!Array.isArray(value)) return [];
  const max = maxIntroSectionsForKind(kind);
  const sections: ExhibitorIntroSection[] = [];
  for (const entry of value) {
    if (sections.length >= max) break;
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const imageUrl =
      typeof record.imageUrl === 'string' && record.imageUrl
        ? record.imageUrl
        : null;
    const text =
      typeof record.text === 'string'
        ? record.text.slice(0, MAX_EXHIBITOR_INTRO_TEXT_LENGTH)
        : '';
    if (!imageUrl && !text.trim()) continue;
    sections.push({ imageUrl, text });
  }
  return sections;
}

/**
 * 紹介セクションの入力を検証する（純粋関数・テスト対象）。
 * 画像は URL 貼り付けのみで https 必須（プロフィール写真と同じ作法）。
 * 空の画像URLは「画像なし」（null）に正規化し、画像も文章も無い段は
 * 保存しない。段数が上限を超えたらエラーにする。
 */
export function normalizeIntroSectionsInput(
  input: unknown,
  kind: ExhibitorKind = 'shop',
): ExhibitorIntroSection[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new Error('紹介セクションの形式が不正です');
  }
  const max = maxIntroSectionsForKind(kind);
  if (input.length > max) {
    throw new Error(`紹介セクションは${max}段までです`);
  }
  const sections: ExhibitorIntroSection[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('紹介セクションの形式が不正です');
    }
    const record = entry as Record<string, unknown>;
    let imageUrl: string | null = null;
    if (typeof record.imageUrl === 'string' && record.imageUrl.trim()) {
      const url = record.imageUrl.trim();
      if (!url.startsWith('https://')) {
        throw new Error(
          '紹介セクションの画像URLは https:// で始まるものを入力してください',
        );
      }
      imageUrl = url;
    }
    const text =
      typeof record.text === 'string' ? record.text.trim() : '';
    if (text.length > MAX_EXHIBITOR_INTRO_TEXT_LENGTH) {
      throw new Error(
        `紹介セクションの文章は${MAX_EXHIBITOR_INTRO_TEXT_LENGTH}文字以内で入力してください`,
      );
    }
    if (!imageUrl && !text) continue;
    sections.push({ imageUrl, text });
  }
  return sections;
}

function mapExhibitor(
  id: string,
  data: Record<string, unknown>,
): EventExhibitor {
  return {
    id,
    kind: parseExhibitorKind(data.kind),
    name: String(data.name ?? ''),
    description:
      typeof data.description === 'string' ? data.description : '',
    chatComment:
      typeof data.chatComment === 'string'
        ? data.chatComment
            .trim()
            .replace(/\s*\n\s*/g, ' ')
            .slice(0, MAX_EXHIBITOR_CHAT_COMMENT_LENGTH)
        : '',
    chatIconUrl:
      typeof data.chatIconUrl === 'string' &&
      data.chatIconUrl.startsWith('https://')
        ? data.chatIconUrl
        : null,
    imageUrl:
      typeof data.imageUrl === 'string' && data.imageUrl
        ? data.imageUrl
        : null,
    introSections: parseIntroSections(
      data.introSections,
      parseExhibitorKind(data.kind),
    ),
    company: parseExhibitorCompany(data.company),
    pageStyle: parseAdvertiserPageStyle(data.pageStyle),
    lpPage: parseLpPage(data.lpPage, parseExhibitorKind(data.kind)),
    email:
      typeof data.email === 'string' && data.email ? data.email : null,
    hasAccessCode:
      typeof data.accessCode === 'string' && data.accessCode.length > 0,
    lang: normalizeLocale(data.lang),
    billingSuspended: data.billingSuspended === true,
    couponPaid: data.couponPaid === true,
  };
}

export interface EventCoupon {
  id: string;
  exhibitorId: string;
  exhibitorName: string;
  title: string;
  description: string;
  /** タイトルの言語別マップ（作成時に自動翻訳） */
  titleI18n: Partial<Record<Locale, string>>;
  /** 説明文の言語別マップ（同上） */
  descriptionI18n: Partial<Record<Locale, string>>;
  keywords: string[];
  active: boolean;
  /** クーポン画像（URL）。未設定（旧ドキュメント含む）は null。 */
  imageUrl: string | null;
  /**
   * 主催者の認証待ちかどうか。お店が投稿方式「認証オン／課金」で
   * 出したクーポンは、主催者が認証するまで true になる。認証待ちの
   * クーポンは参拝者に一切見せず、取得もできない（可視判定は
   * visibleCatalogCoupons と claimCoupon が担保する）。
   * 導入前に作られたドキュメントには項目自体が無いため、読み取り時は
   * false（公開済み）に倒す。active とは独立の軸。
   */
  pendingApproval: boolean;
}

/** Firestore のクーポンドキュメントを EventCoupon に整える。 */
function mapCoupon(id: string, data: Record<string, unknown>): EventCoupon {
  return {
    id,
    exhibitorId: String(data.exhibitorId ?? ''),
    exhibitorName: String(data.exhibitorName ?? ''),
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    titleI18n: parseLocalizedTexts(data.titleI18n),
    descriptionI18n: parseLocalizedTexts(data.descriptionI18n),
    keywords: Array.isArray(data.keywords) ? (data.keywords as string[]) : [],
    active: data.active !== false,
    imageUrl:
      typeof data.imageUrl === 'string' && data.imageUrl
        ? data.imageUrl
        : null,
    pendingApproval: data.pendingApproval === true,
  };
}

/**
 * クーポン画像URLの入力を検証する（純粋関数・テスト対象）。
 * お店ページの写真（normalizeExhibitorProfileInput）と同じ作法:
 * URL 貼り付けのみで https 必須。空は「画像なし」（null）に正規化する。
 */
export function normalizeCouponImageUrl(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const url = input.trim();
  if (!url.startsWith('https://')) {
    throw new Error(
      'クーポン画像のURLは https:// で始まるものを入力してください',
    );
  }
  return url;
}

// ─── 純粋関数: クーポン画像のアップロード検証 ───

/** クーポン画像1枚の上限サイズ（投稿写真と同じ 5MB）。 */
export const COUPON_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** 受け付けるクーポン画像の Content-Type と拡張子の対応。 */
export const COUPON_PHOTO_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export type CouponPhotoValidation =
  | { ok: true; extension: string }
  | { ok: false; error: string };

/**
 * クーポン画像の検証（純粋関数）。投稿写真の validateSocialPhoto
 * （lib/event-social.ts）と同形。jpg/png/webp のみ、1枚5MBまで。
 * アップロード API が保存前に呼ぶ。
 */
export function validateCouponPhoto(input: {
  contentType: string;
  size: number;
}): CouponPhotoValidation {
  const extension = COUPON_PHOTO_EXTENSIONS[input.contentType];
  if (!extension) {
    return {
      ok: false,
      error: '画像は JPEG / PNG / WebP のいずれかでアップロードしてください',
    };
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: '画像ファイルが空です' };
  }
  if (input.size > COUPON_PHOTO_MAX_BYTES) {
    return { ok: false, error: '画像は1枚5MBまでです' };
  }
  return { ok: true, extension };
}

/** クーポン画像の保存先パス（投稿写真の social-photos と同じ並び）。 */
export function couponPhotoStoragePath(
  eventId: string,
  fileName: string,
): string {
  return `events/${eventId}/coupon-photos/${fileName}`;
}

// ─── 純粋関数: お店の写真のアップロード検証 ───

/** お店の写真1枚の上限サイズ（クーポン画像と同じ 5MB）。 */
export const EXHIBITOR_PHOTO_MAX_BYTES = COUPON_PHOTO_MAX_BYTES;

/** 受け付けるお店の写真の Content-Type と拡張子の対応（クーポン画像と同じ）。 */
export const EXHIBITOR_PHOTO_EXTENSIONS = COUPON_PHOTO_EXTENSIONS;

export type ExhibitorPhotoValidation = CouponPhotoValidation;

/**
 * お店の写真の検証（純粋関数）。クーポン画像（validateCouponPhoto）と
 * 同じ規則（jpg/png/webp のみ、1枚5MBまで）なので、そのまま委譲する。
 * アップロード API が保存前に呼ぶ。
 */
export function validateExhibitorPhoto(input: {
  contentType: string;
  size: number;
}): ExhibitorPhotoValidation {
  return validateCouponPhoto(input);
}

/** お店の写真の保存先パス（クーポン画像の coupon-photos と同じ並び）。 */
export function exhibitorPhotoStoragePath(
  eventId: string,
  fileName: string,
): string {
  return `events/${eventId}/exhibitor-photos/${fileName}`;
}

// ─── 純粋関数: ホーム画面アイコン画像のアップロード検証 ───

/** ホーム画面アイコン画像1枚の上限サイズ（クーポン画像と同じ 5MB）。 */
export const APP_ICON_PHOTO_MAX_BYTES = COUPON_PHOTO_MAX_BYTES;

/** 受け付けるホーム画面アイコン画像の Content-Type と拡張子の対応。 */
export const APP_ICON_PHOTO_EXTENSIONS = COUPON_PHOTO_EXTENSIONS;

export type AppIconPhotoValidation = CouponPhotoValidation;

/**
 * ホーム画面アイコン画像の検証（純粋関数）。クーポン画像
 * （validateCouponPhoto）と同じ規則（jpg/png/webp のみ、1枚5MBまで）
 * なので、そのまま委譲する。アップロード API が保存前に呼ぶ。
 */
export function validateAppIconPhoto(input: {
  contentType: string;
  size: number;
}): AppIconPhotoValidation {
  return validateCouponPhoto(input);
}

/** ホーム画面アイコン画像の保存先パス（クーポン画像と同じ並び）。 */
export function appIconPhotoStoragePath(
  eventId: string,
  fileName: string,
): string {
  return `events/${eventId}/app-icons/${fileName}`;
}

// ─── 純粋関数: AI連携の画像アップロード検証 ───

/** AI連携でアップロードする画像1枚の上限サイズ（クーポン画像と同じ 5MB）。 */
export const AI_UPLOAD_PHOTO_MAX_BYTES = COUPON_PHOTO_MAX_BYTES;

/** 受け付けるAIアップロード画像の Content-Type と拡張子の対応。 */
export const AI_UPLOAD_PHOTO_EXTENSIONS = COUPON_PHOTO_EXTENSIONS;

export type AiUploadPhotoValidation = CouponPhotoValidation;

/**
 * AI連携の画像アップロードの検証（純粋関数）。クーポン画像
 * （validateCouponPhoto）と同じ規則（jpg/png/webp のみ、1枚5MBまで）
 * なので、そのまま委譲する。AI が https の URL を用意しなくても、
 * 画像そのものを送って差し替えられるようにするための入口
 * （/api/ai/v1/... の images エンドポイント）が保存前に呼ぶ。
 */
export function validateAiUploadPhoto(input: {
  contentType: string;
  size: number;
}): AiUploadPhotoValidation {
  return validateCouponPhoto(input);
}

/** AI連携でアップロードした画像の保存先パス（クーポン画像と同じ並び）。 */
export function aiUploadStoragePath(
  eventId: string,
  fileName: string,
): string {
  return `events/${eventId}/ai-uploads/${fileName}`;
}

export interface EventClaim {
  id: string;
  memberId: string;
  couponId: string;
  exhibitorId: string;
  status: 'claimed' | 'redeemed';
}

/**
 * 端末の識別子（匿名認証の uid）から memberId を導く。
 * uid そのものをドキュメントIDにせず、'device:' という接頭辞付きでハッシュ化する
 * （lib/event-register.ts の登録側と同一式にすること）。
 * 初詣は端末認証のみで、電話番号は一切集めない。
 */
export function memberIdForDevice(deviceUid: string): string {
  return createHash('sha256').update(`device:${deviceUid.trim()}`).digest('hex');
}

export function claimIdFor(memberId: string, couponId: string): string {
  return `${memberId}_${couponId}`;
}

/** クーポン検索（会社名・タイトル・説明・キーワードに部分一致、大文字小文字を無視）。 */
export function filterCoupons(coupons: EventCoupon[], query: string): EventCoupon[] {
  const q = query.trim().toLowerCase();
  if (!q) return coupons;
  return coupons.filter((coupon) => {
    const haystack = [
      coupon.title,
      coupon.description,
      coupon.exhibitorName,
      ...coupon.keywords,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export type RedemptionActor =
  | { type: 'organizer' }
  | { type: 'exhibitor'; exhibitorId: string };

export type RedemptionDecision =
  | { allowed: true }
  | { allowed: false; reason: 'not-owner' | 'already-redeemed' | 'coupon-inactive' };

/**
 * 消込可否の判定（純粋関数）。
 * - 出店者は自社クーポンのみ。主催者は全クーポン可。
 * - 消込済みの取得記録は二度消しできない。
 */
export function evaluateRedemption(
  actor: RedemptionActor,
  coupon: Pick<EventCoupon, 'exhibitorId' | 'active'>,
  claim: Pick<EventClaim, 'status'>,
): RedemptionDecision {
  if (actor.type === 'exhibitor' && actor.exhibitorId !== coupon.exhibitorId) {
    return { allowed: false, reason: 'not-owner' };
  }
  if (!coupon.active) return { allowed: false, reason: 'coupon-inactive' };
  if (claim.status === 'redeemed') return { allowed: false, reason: 'already-redeemed' };
  return { allowed: true };
}

function eventRef(eventId: string) {
  return db.collection('events').doc(eventId);
}

function exhibitorsRef(eventId: string) {
  return eventRef(eventId).collection(EVENT_EXHIBITORS_COLLECTION);
}

function couponsRef(eventId: string) {
  return eventRef(eventId).collection(EVENT_COUPONS_COLLECTION);
}

// ─── 出店者 ───

/**
 * お店の写真URLの入力を検証する（純粋関数・テスト対象）。
 * クーポン画像（normalizeCouponImageUrl）と同じ作法: URL 貼り付けは
 * https 必須。空は「写真なし」（null）に正規化する。アップロードで
 * 得た URL も https なので、そのまま通る。
 */
export function normalizeExhibitorImageUrl(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const url = input.trim();
  if (!url.startsWith('https://')) {
    throw new Error('写真のURLは https:// で始まるものを入力してください');
  }
  return url;
}

/**
 * 出店者ページのプロフィール（紹介文・写真URL）の入力を検証する
 * （純粋関数・テスト対象）。写真は URL 貼り付け／アップロードの
 * どちらでも https 必須。空の写真URLは「写真なし」（null）に正規化する。
 */
export function normalizeExhibitorProfileInput(input: {
  description?: unknown;
  imageUrl?: unknown;
}): { description: string; imageUrl: string | null } {
  const description =
    typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > MAX_EXHIBITOR_DESCRIPTION_LENGTH) {
    throw new Error(
      `紹介文は${MAX_EXHIBITOR_DESCRIPTION_LENGTH}文字以内で入力してください`,
    );
  }
  return { description, imageUrl: normalizeExhibitorImageUrl(input.imageUrl) };
}

/**
 * 出店者の「ひとこと」の入力を検証する（純粋関数・テスト対象）。
 * 前後の空白と改行を除き、上限を超えたらエラー。未指定は空文字。
 */
export function normalizeExhibitorChatComment(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') {
    throw new Error('ひとことの形式が不正です');
  }
  const comment = input.trim().replace(/\s*\n\s*/g, ' ');
  if (comment.length > MAX_EXHIBITOR_CHAT_COMMENT_LENGTH) {
    throw new Error(
      `ひとことは${MAX_EXHIBITOR_CHAT_COMMENT_LENGTH}文字以内で入力してください`,
    );
  }
  return comment;
}

/** 出店者の「ひとこと」を保存する。 */
export async function updateExhibitorChatComment(
  eventId: string,
  exhibitorId: string,
  chatComment: string,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ chatComment });
}

/**
 * 出店者のチャットアイコン画像 URL の入力を検証する（純粋関数）。
 * 写真 URL と同じ規則（空は「アイコンなし」= null、値がある場合は
 * https 必須）。長さ上限も画像 URL の作法に合わせる。
 */
export function normalizeExhibitorChatIconUrl(input: unknown): string | null {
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

/** 出店者のチャットアイコン画像 URL を保存する（null で解除）。 */
export async function updateExhibitorChatIconUrl(
  eventId: string,
  exhibitorId: string,
  chatIconUrl: string | null,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ chatIconUrl });
}

/** LP風ページのスロットを保存する（null でクリア）。 */
export async function updateExhibitorLpPage(
  eventId: string,
  exhibitorId: string,
  lpPage: ExhibitorLpPage | null,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ lpPage });
}

/** お店ページの紹介セクション（画像＋文章）を保存する。 */
export async function updateExhibitorIntroSections(
  eventId: string,
  exhibitorId: string,
  introSections: ExhibitorIntroSection[],
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ introSections });
}

/**
 * 会社情報の部分更新（純粋関数・テスト対象）。
 * 送られた項目だけを現在値に差し替えてから検証する（PATCH 用）。
 */
export function mergeExhibitorCompanyInput(
  current: ExhibitorCompany,
  raw: Record<string, unknown>,
): ExhibitorCompany {
  const keep = (v: string | null) => v ?? undefined;
  return normalizeExhibitorCompanyInput({
    overview: raw.overview !== undefined ? raw.overview : current.overview,
    address: raw.address !== undefined ? raw.address : keep(current.address),
    url: raw.url !== undefined ? raw.url : keep(current.url),
    email: raw.email !== undefined ? raw.email : keep(current.email),
    phone: raw.phone !== undefined ? raw.phone : keep(current.phone),
  });
}

/** 会社情報（会社概要・住所・URL・メール・電話番号）を保存する。 */
export async function updateExhibitorCompany(
  eventId: string,
  exhibitorId: string,
  company: ExhibitorCompany,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ company });
}

/** 出店者ページのプロフィール（紹介文・写真URL）を保存する。 */
/** 広告主ページの形（ベーシック／LP風）を保存する。 */
export async function updateAdvertiserPageStyle(
  eventId: string,
  exhibitorId: string,
  pageStyle: AdvertiserPageStyle,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ pageStyle });
}

export async function updateExhibitorProfile(
  eventId: string,
  exhibitorId: string,
  profile: { description: string; imageUrl: string | null },
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({
      description: profile.description,
      imageUrl: profile.imageUrl,
    });
}

/** 出店者の表示言語（個人の選択）を保存する。 */
export async function updateExhibitorLanguage(
  eventId: string,
  exhibitorId: string,
  lang: Locale,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ lang });
}

/**
 * 出店者の掲載停止フラグを立て下げする（出店者課金オプション専用。
 * 呼び出しは lib/event-billing.ts の Webhook 適用と終了時処理だけ）。
 */
export async function setExhibitorBillingSuspended(
  eventId: string,
  exhibitorId: string,
  suspended: boolean,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ billingSuspended: suspended });
}

/**
 * 出店者のクーポン課金フラグを立て下げする（課金管理画面の
 * 出店者ごとの切り替え用。呼び出しは主催者 API だけ）。
 */
export async function setExhibitorCouponPaid(
  eventId: string,
  exhibitorId: string,
  couponPaid: boolean,
): Promise<void> {
  await eventRef(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId)
    .update({ couponPaid });
}

export type ShopCouponSubmissionDecision =
  | { allowed: true; pendingApproval: boolean }
  | { allowed: false; reason: 'coupons-disabled' };

/**
 * お店（出店者）がクーポンを出せるかと、出した場合に認証待ちに
 * なるかの判定（純粋関数・テスト対象）。イベントのクーポン設定
 * （lib/event.ts の CouponSettings）が正本:
 * - 仕組み全体がオフなら出せない。
 * - 方式「課金」では、未入金（couponPaid でない）のお店もクーポンは
 *   作れる。ただし認証待ちのまま公開されず、入金（Stripe 自動／
 *   主催者の手動確認）後に主催者が認証して初めて公開される。
 * - 方式「認証オン」と「課金」は主催者の認証待ちになる。
 *   「そのまま公開」は即公開。
 * 主催者の作成はこの判定を通らない（従来どおり即公開）。
 */
export function evaluateShopCouponSubmission(
  settings: CouponSettings,
  exhibitor: Pick<EventExhibitor, 'couponPaid'>,
): ShopCouponSubmissionDecision {
  void exhibitor;
  if (!settings.enabled) {
    return { allowed: false, reason: 'coupons-disabled' };
  }
  return {
    allowed: true,
    pendingApproval: settings.mode !== 'immediate',
  };
}

/**
 * 投稿方式「課金」で未入金のため、まだ公開できない店舗かどうか
 * （純粋関数・テスト対象）。クーポン一覧のグレーアウト表示と
 * 認証可否・公開カタログの可視判定で共通に使う。
 */
export function isCouponPostingUnpaid(
  settings: CouponSettings,
  exhibitor: { couponPaid?: boolean },
): boolean {
  return settings.mode === 'paid' && !exhibitor.couponPaid;
}

/**
 * 参拝者カタログの可視判定（純粋関数・テスト対象）:
 * 掲載停止中（billingSuspended）の出店者のクーポンは参拝者に渡さない。
 * 認証待ち（pendingApproval）のクーポンも参拝者に渡さない。
 * 取得済みクーポン（claims）の表示・消込はここでは扱わない（止めない）。
 */
export function visibleCatalogCoupons(
  coupons: EventCoupon[],
  exhibitors: Array<
    Pick<EventExhibitor, 'id' | 'billingSuspended'> & {
      couponPaid?: boolean;
    }
  >,
  settings?: CouponSettings,
): EventCoupon[] {
  const suspendedIds = new Set(
    exhibitors.filter((e) => e.billingSuspended).map((e) => e.id),
  );
  // 投稿方式「課金」で未入金の店舗のクーポンは、認証済みでも公開しない
  // （入金後に自動で戻る）。
  const unpaidIds = new Set(
    settings
      ? exhibitors
          .filter((e) => isCouponPostingUnpaid(settings, e))
          .map((e) => e.id)
      : [],
  );
  if (
    suspendedIds.size === 0 &&
    unpaidIds.size === 0 &&
    !coupons.some((coupon) => coupon.pendingApproval)
  ) {
    return coupons;
  }
  return coupons.filter(
    (coupon) =>
      !coupon.pendingApproval &&
      !suspendedIds.has(coupon.exhibitorId) &&
      !unpaidIds.has(coupon.exhibitorId),
  );
}

export async function createExhibitor(
  eventId: string,
  input: {
    name: string;
    email?: string | null;
    lang?: Locale;
    kind?: ExhibitorKind;
    imageUrl?: string | null;
  },
): Promise<EventExhibitor> {
  const name = input.name.trim();
  if (!name) throw new Error('出店者名が必要です');
  const event = await getEvent(eventId);
  const ref = exhibitorsRef(eventId).doc();
  const email = input.email?.trim().toLowerCase() || null;
  const exhibitor: EventExhibitor = {
    id: ref.id,
    kind: input.kind ?? 'shop',
    name,
    description: '',
    chatComment: '',
    chatIconUrl: null,
    imageUrl: normalizeExhibitorImageUrl(input.imageUrl),
    introSections: [],
    company: emptyExhibitorCompany(),
    pageStyle: 'basic',
    lpPage: null,
    email,
    hasAccessCode: false,
    lang: resolveLocale(input.lang, event?.defaultLocale),
    billingSuspended: false,
    couponPaid: false,
  };
  // hasAccessCode はドキュメントの accessCode フィールドから導く表示用の値で、
  // 保存するのは実フィールド（email / lang）だけ。
  const { hasAccessCode: _displayOnly, ...stored } = exhibitor;
  await ref.set({ ...stored, createdAt: FieldValue.serverTimestamp() });
  return exhibitor;
}

export async function listExhibitors(eventId: string): Promise<EventExhibitor[]> {
  const snap = await exhibitorsRef(eventId).get();
  return snap.docs.map((doc) => mapExhibitor(doc.id, doc.data()));
}

export async function getExhibitor(
  eventId: string,
  exhibitorId: string,
): Promise<EventExhibitor | null> {
  const doc = await exhibitorsRef(eventId).doc(exhibitorId).get();
  if (!doc.exists) return null;
  return mapExhibitor(doc.id, doc.data()!);
}

// ─── クーポン ───

/** クーポン上限に達しているか（上限はイベント設定の契約枠）。 */
export function isCouponCapReached(couponCount: number, couponCap: number): boolean {
  return couponCount >= couponCap;
}

export async function createCoupon(
  eventId: string,
  input: {
    exhibitorId: string;
    title: string;
    description?: string;
    keywords?: string[];
    imageUrl?: string | null;
    /**
     * 主催者の認証待ちとして作るかどうか。お店の投稿で方式が
     * 「認証オン／課金」のときだけ true（判定は
     * evaluateShopCouponSubmission）。主催者の作成は従来どおり
     * false（即公開）。
     */
    pendingApproval?: boolean;
  },
): Promise<EventCoupon> {
  const exhibitor = await getExhibitor(eventId, input.exhibitorId);
  if (!exhibitor) throw new Error('出店者が見つかりません');
  const title = input.title.trim();
  if (!title) throw new Error('クーポンのタイトルが必要です');

  const event = await getEvent(eventId);
  const couponCap = event?.couponCap ?? MAX_COUPONS_PER_EVENT;
  const countSnap = await couponsRef(eventId).count().get();
  if (isCouponCapReached(countSnap.data().count, couponCap)) {
    throw new Error(`クーポンはイベント全体で最大${couponCap}件までです`);
  }

  const ref = couponsRef(eventId).doc();
  const description = (input.description ?? '').trim();
  // 作成時に翻訳を揃える。失敗時は空マップで続行（原文表示にフォールバック）。
  const [titleI18n, descriptionI18n] = await Promise.all([
    translateText(title),
    translateText(description),
  ]);
  const coupon: EventCoupon = {
    id: ref.id,
    exhibitorId: exhibitor.id,
    exhibitorName: exhibitor.name,
    title,
    description,
    titleI18n,
    descriptionI18n,
    keywords: (input.keywords ?? []).map((k) => k.trim()).filter(Boolean),
    active: true,
    imageUrl: normalizeCouponImageUrl(input.imageUrl),
    pendingApproval: input.pendingApproval === true,
  };
  await ref.set({ ...coupon, createdAt: FieldValue.serverTimestamp() });
  return coupon;
}

export async function listCoupons(eventId: string): Promise<EventCoupon[]> {
  const snap = await couponsRef(eventId).get();
  return snap.docs.map((doc) => mapCoupon(doc.id, doc.data()));
}

export async function getCoupon(
  eventId: string,
  couponId: string,
): Promise<EventCoupon | null> {
  const doc = await couponsRef(eventId).doc(couponId).get();
  if (!doc.exists) return null;
  return mapCoupon(doc.id, doc.data()!);
}

export interface UpdateCouponInput {
  title?: string;
  description?: string;
  keywords?: string[];
  /** 公開するかどうか（active フラグ）。 */
  active?: boolean;
  /**
   * 認証待ちかどうか。主催者の認証（true → false）でのみ使う。
   * undefined は変更しない。
   */
  pendingApproval?: boolean;
  /**
   * クーポン画像URL。undefined は変更しない、null は画像を外す、
   * 文字列はその URL に差し替える（https 必須・検証あり）。
   */
  imageUrl?: string | null;
}

/**
 * クーポンの編集（AI編集 API 用に追加。管理画面には従来クーポン編集
 * 自体が無い）。タイトル・説明を変えた場合は翻訳を作り直す
 * （createCoupon と同じ作法）。出店者の付け替えは扱わない。
 * 無ければ null を返す。
 */
export async function updateCoupon(
  eventId: string,
  couponId: string,
  input: UpdateCouponInput,
): Promise<EventCoupon | null> {
  const existing = await getCoupon(eventId, couponId);
  if (!existing) return null;

  const title =
    input.title !== undefined ? input.title.trim() : existing.title;
  if (!title) throw new Error('クーポンのタイトルが必要です');
  const description =
    input.description !== undefined
      ? input.description.trim()
      : existing.description;
  const keywords =
    input.keywords !== undefined
      ? input.keywords.map((k) => k.trim()).filter(Boolean)
      : existing.keywords;
  const active =
    input.active !== undefined ? input.active : existing.active;
  const pendingApproval =
    input.pendingApproval !== undefined
      ? input.pendingApproval
      : existing.pendingApproval;
  const imageUrl =
    input.imageUrl !== undefined
      ? normalizeCouponImageUrl(input.imageUrl)
      : existing.imageUrl;

  const titleChanged = title !== existing.title;
  const descriptionChanged = description !== existing.description;
  const [titleI18n, descriptionI18n] = await Promise.all([
    titleChanged ? translateText(title) : Promise.resolve(existing.titleI18n),
    descriptionChanged
      ? translateText(description)
      : Promise.resolve(existing.descriptionI18n),
  ]);

  const updated: EventCoupon = {
    ...existing,
    title,
    description,
    titleI18n,
    descriptionI18n,
    keywords,
    active,
    imageUrl,
    pendingApproval,
  };
  await couponsRef(eventId)
    .doc(couponId)
    .update({
      title,
      description,
      titleI18n,
      descriptionI18n,
      keywords,
      active,
      imageUrl,
      pendingApproval,
    });
  return updated;
}

export type DeleteCouponResult =
  | { ok: true; coupon: EventCoupon }
  | { ok: false; reason: 'not-found' }
  | {
      ok: false;
      reason: 'has-claims';
      coupon: EventCoupon;
      claimedCount: number;
      redeemedCount: number;
    };

/**
 * クーポンの削除（AI編集 API 用に追加。管理画面にはクーポン削除自体が無い）。
 * 参拝者の取得記録（claims）が残っているクーポンは消さない
 * （出店者削除の「履歴があるものは消せない」と同じ鉄則。取得済みの
 * クーポンは参拝者の手元にある資産で、消すと消込・集計の履歴が壊れる）。
 * その場合は非公開化（active: false）で代替してもらう。
 * 削除するのは coupons のドキュメントだけ（claims は件数0が前提）。
 */
export async function deleteCoupon(
  eventId: string,
  couponId: string,
): Promise<DeleteCouponResult> {
  const coupon = await getCoupon(eventId, couponId);
  if (!coupon) return { ok: false, reason: 'not-found' };
  const counts = await countClaimsByCoupon(eventId, couponId);
  if (counts.claimedCount > 0) {
    return { ok: false, reason: 'has-claims', coupon, ...counts };
  }
  await couponsRef(eventId).doc(couponId).delete();
  return { ok: true, coupon };
}

// ─── 取得 ───

export type ClaimResult =
  | { ok: true; claimId: string; alreadyClaimed: boolean }
  | { ok: false; status: number; error: string };

export async function claimCoupon(
  eventId: string,
  couponId: string,
  memberId: string,
): Promise<ClaimResult> {
  const event = await getEvent(eventId);
  if (!event) return { ok: false, status: 404, error: 'イベントが見つかりません' };

  const memberRef = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.members)
    .doc(memberId);
  const memberSnap = await memberRef.get();
  if (!memberSnap.exists) {
    return { ok: false, status: 403, error: '先にイベントへ登録してください' };
  }

  const coupon = await getCoupon(eventId, couponId);
  if (!coupon || !coupon.active || coupon.pendingApproval) {
    // 認証待ちのクーポンは参拝者には存在自体を見せない（404 に倒す）
    return { ok: false, status: 404, error: 'クーポンが見つかりません' };
  }

  const claimId = claimIdFor(memberId, couponId);
  const claimRef = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.claims)
    .doc(claimId);
  const claimSnap = await claimRef.get();
  if (claimSnap.exists) {
    // 取得済みは冪等に成功として返す（再取得で二重に持たせない）
    return { ok: true, claimId, alreadyClaimed: true };
  }

  await claimRef.set({
    memberId,
    couponId,
    exhibitorId: coupon.exhibitorId,
    status: 'claimed',
    claimedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true, claimId, alreadyClaimed: false };
}

export interface MemberClaimView {
  claimId: string;
  couponId: string;
  title: string;
  exhibitorName: string;
  status: 'claimed' | 'redeemed';
  /** クーポン画像（削除済み・未設定は null）。 */
  imageUrl: string | null;
}

/** 参拝者本人の取得済みクーポン一覧（クーポン情報を付けて返す）。
 * locale があればタイトルをその言語で返す（作成時の自動翻訳を使用）。 */
export async function listClaimsByMember(
  eventId: string,
  memberId: string,
  locale?: Locale,
): Promise<MemberClaimView[]> {
  const snap = await eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.claims)
    .where('memberId', '==', memberId)
    .get();
  const event = locale ? await getEvent(eventId) : null;
  const views: MemberClaimView[] = [];
  for (const doc of snap.docs) {
    const data = doc.data();
    const coupon = await getCoupon(eventId, String(data.couponId ?? ''));
    views.push({
      claimId: doc.id,
      couponId: String(data.couponId ?? ''),
      title: coupon
        ? (locale
            ? pickLocalizedText(coupon.titleI18n, locale, event?.defaultLocale)
            : '') || coupon.title
        : locale
          ? uiText(locale, 'deletedCoupon')
          : '（削除されたクーポン）',
      exhibitorName: coupon?.exhibitorName ?? '',
      status: data.status === 'redeemed' ? 'redeemed' : 'claimed',
      imageUrl: coupon?.imageUrl ?? null,
    });
  }
  return views;
}

// ─── 件数集計 ───

export interface CouponClaimCounts {
  claimedCount: number;
  redeemedCount: number;
}

/** 取得記録をクーポンごとに集計する純粋関数。
 * claimedCount は取得総数、redeemedCount はそのうち消込済みの数。 */
export function tallyClaimsByCoupon(
  claims: Array<Pick<EventClaim, 'couponId' | 'status'>>,
): Map<string, CouponClaimCounts> {
  const tally = new Map<string, CouponClaimCounts>();
  for (const claim of claims) {
    const counts = tally.get(claim.couponId) ?? { claimedCount: 0, redeemedCount: 0 };
    counts.claimedCount += 1;
    if (claim.status === 'redeemed') counts.redeemedCount += 1;
    tally.set(claim.couponId, counts);
  }
  return tally;
}

/** 1クーポン分の取得・消込件数を返す（削除可否の判定用）。
 * claims ドキュメントは couponId を保持するので、そのクーポンの分だけを
 * 1クエリで読む。 */
export async function countClaimsByCoupon(
  eventId: string,
  couponId: string,
): Promise<CouponClaimCounts> {
  const snap = await eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.claims)
    .where('couponId', '==', couponId)
    .get();
  const tally = tallyClaimsByCoupon(
    snap.docs.map((doc) => {
      const data = doc.data();
      return {
        couponId: String(data.couponId ?? ''),
        status: (data.status === 'redeemed' ? 'redeemed' : 'claimed') as EventClaim['status'],
      };
    }),
  );
  return tally.get(couponId) ?? { claimedCount: 0, redeemedCount: 0 };
}

/** 1出店者分の取得・消込件数をクーポンごとに返す（出店者画面の件数表示用）。
 * claims ドキュメントは exhibitorId を保持するので、その出店者の分だけを
 * 1クエリで読み、他社の記録には触れない。 */
export async function countClaimsByExhibitor(
  eventId: string,
  exhibitorId: string,
): Promise<Map<string, CouponClaimCounts>> {
  const snap = await eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.claims)
    .where('exhibitorId', '==', exhibitorId)
    .get();
  return tallyClaimsByCoupon(
    snap.docs.map((doc) => {
      const data = doc.data();
      return {
        couponId: String(data.couponId ?? ''),
        status: (data.status === 'redeemed' ? 'redeemed' : 'claimed') as EventClaim['status'],
      };
    }),
  );
}

// ─── 消込 ───

export type RedeemResult =
  | { ok: true; claimId: string }
  | { ok: false; status: number; error: string };

type RedemptionRejection = 'not-owner' | 'already-redeemed' | 'coupon-inactive';

const REDEMPTION_ERRORS: Record<
  RedemptionRejection,
  { status: number; error: string }
> = {
  'not-owner': { status: 403, error: '他社のクーポンは消込できません' },
  'already-redeemed': { status: 409, error: 'このクーポンは消込済みです' },
  'coupon-inactive': { status: 409, error: 'このクーポンは現在無効です' },
};

export async function redeemClaim(
  eventId: string,
  claimId: string,
  actor: RedemptionActor,
): Promise<RedeemResult> {
  const claimRef = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.claims)
    .doc(claimId);
  const redemptionRef = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.redemptions)
    .doc(claimId);

  return db.runTransaction(async (tx) => {
    const claimSnap = await tx.get(claimRef);
    if (!claimSnap.exists) {
      return { ok: false, status: 404, error: '取得記録が見つかりません' } as RedeemResult;
    }
    const claimData = claimSnap.data()!;
    const claim: EventClaim = {
      id: claimSnap.id,
      memberId: String(claimData.memberId ?? ''),
      couponId: String(claimData.couponId ?? ''),
      exhibitorId: String(claimData.exhibitorId ?? ''),
      status: claimData.status === 'redeemed' ? 'redeemed' : 'claimed',
    };

    const coupon = await getCoupon(eventId, claim.couponId);
    if (!coupon) {
      return { ok: false, status: 404, error: 'クーポンが見つかりません' } as RedeemResult;
    }

    const decision = evaluateRedemption(actor, coupon, claim);
    if (!decision.allowed) {
      const response = REDEMPTION_ERRORS[decision.reason];
      return { ok: false, status: response.status, error: response.error } as RedeemResult;
    }

    tx.update(claimRef, {
      status: 'redeemed',
      redeemedAt: FieldValue.serverTimestamp(),
      redeemedBy: actor.type === 'organizer' ? 'organizer' : actor.exhibitorId,
    });
    tx.set(redemptionRef, {
      claimId,
      couponId: claim.couponId,
      exhibitorId: coupon.exhibitorId,
      memberId: claim.memberId,
      redeemedBy: actor.type === 'organizer' ? 'organizer' : actor.exhibitorId,
      redeemedAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, claimId } as RedeemResult;
  });
}
