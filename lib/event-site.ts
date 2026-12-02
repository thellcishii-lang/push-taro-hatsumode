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

/** 特設サイトの表示設定一式（イベントドキュメントの siteSettings 項目）。 */
export interface SiteSettings {
  /**
   * テーマカラー（#RRGGBB）。サイトのタグ・ボタン・アクセントの色。
   * 未設定は null で、本家側が初詣の赤（#d93a2b）に倒す。
   */
  themeColor: string | null;
  topVisual: SiteTopVisual;
  /** トップの説明エリアのブロック（終了後のトップの主体） */
  topBlocks: SiteBlock[];
  /** 地図ブロックに出す住所 */
  mapAddress: string;
  /** 地図ブロックの補足（駐車場など） */
  mapNote: string;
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
   * 独自ドメインの申請ミラー（表示専用）。
   * 正は本家（push-taro.com）の customDomains レジストリで、ここには
   * 申請したホスト名と最後に確認した状態だけを写す。コンソールの
   * 独自ドメイン欄を開くたびに本家へ照会して更新する
   * （lib/custom-domain-server.ts）。
   */
  customDomain: SiteCustomDomain | null;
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
  blocks: SiteBlock[];
  published: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** お題への投稿（themePosts サブコレクションのドキュメント）。 */
export interface ThemePost {
  id: string;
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
export const MAX_THEME_TITLE_LENGTH = 60;
export const MAX_SITE_PAGE_TITLE_LENGTH = 60;
export const MAX_THEME_POST_TEXT_LENGTH = 200;
export const MAX_THEME_POST_NAME_LENGTH = 20;
/** 公開 API が返すお題投稿の最大件数（新しい順）。 */
export const MAX_PUBLIC_THEME_POSTS = 50;

export function emptySiteSettings(): SiteSettings {
  return {
    themeColor: null,
    topVisual: { mode: 'single', images: [] },
    topBlocks: [],
    mapAddress: '',
    mapNote: '',
    notices: [],
    timetable: [],
    theme: { enabled: false, title: '' },
    snsPostEnabled: false,
    snsFilters: [...DEFAULT_SNS_FILTERS],
    customDomain: null,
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
    topVisual: normalizeTopVisual(record.topVisual),
    topBlocks: normalizeSiteBlocks(record.topBlocks),
    mapAddress: normalizeShortText(record.mapAddress, '住所', MAX_MAP_ADDRESS_LENGTH),
    mapNote: normalizeShortText(record.mapNote, '地図の補足', MAX_MAP_NOTE_LENGTH),
    notices: normalizeNotices(record.notices),
    timetable: normalizeTimetable(record.timetable),
    theme: normalizeTheme(record.theme),
    snsPostEnabled: record.snsPostEnabled === true,
    snsFilters: normalizeSnsFilters(record.snsFilters),
    customDomain: normalizeSiteCustomDomain(record.customDomain),
  };
}

/** 読み取り用: 特設サイト設定一式。未設定は既定値に倒す。 */
export function parseSiteSettings(value: unknown): SiteSettings {
  const record = asRecord(value);
  if (!record) return emptySiteSettings();
  return {
    themeColor: parseThemeColor(record.themeColor),
    topVisual: parseTopVisual(record.topVisual),
    topBlocks: parseSiteBlocks(record.topBlocks),
    mapAddress: parseShortText(record.mapAddress, MAX_MAP_ADDRESS_LENGTH),
    mapNote: parseShortText(record.mapNote, MAX_MAP_NOTE_LENGTH),
    notices: parseNotices(record.notices),
    timetable: parseTimetable(record.timetable),
    theme: parseTheme(record.theme),
    snsPostEnabled: record.snsPostEnabled === true,
    snsFilters: parseSnsFilters(record.snsFilters),
    customDomain: parseSiteCustomDomain(record.customDomain),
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
