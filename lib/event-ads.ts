// lib/event-ads.ts
// Push-taro 初詣 の広告枠（広告主の広告ページ・クーポンページ・広告主ページ）。
//
// 仕組み（町おこしの広告 lib/event-ads.ts と同じ pending/live 方式）:
// - 主催者が設定画面で広告を有効にし、枠数（adsSlots）と料金
//   （adsPrice）を決める。広告主（種別 'advertiser' の出店者。参加店も
//   同じ作法で出せる）は料金を払って広告を出せる。
// - 広告の内容は出店者ドキュメント（exhibitors/{id}）のトップレベル
//   項目 `ad` に持つ（プロフィールの外: 他の保存で消えないように。
//   billingSuspended と同じ考え方）。
// - 承認制: 広告主が保存すると「申請中（pending）」版になり、掲載中
//   （live）版は主催人が承認するまで変わらない。承認で pending が
//   live に繰り上がり、却下すると pending は破棄される（live は不変）。
//   掲載期間中は何度でも編集でき、そのたびに同じ承認を通る。
// - クーポンも広告の内容の一部として同じ pending/live で扱う:
//   掲載版にクーポンがある間だけ、実体のクーポン（coupons/{couponId}）が
//   有効化され、参拝者が取得できる。申請版の編集は公開中のクーポンに
//   一切影響しない。
// - 掲載可否はここで算出する: 承認（live があること）に加えて、有料の
//   間は主催者の入金確認（adPlacements の status が active）が必要、
//   無料（料金 0）の間は承認だけでよい。町おこしは管理人自身の
//   Stripe サブスクリプションで課金するが、初詣 v1 は入金確認を
//   主催者の手動記録（markAdPaid）で担う（記録の形は町おこしの
//   adPlacements に揃え、将来 Stripe 化できるようにしてある）。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import { getEvent } from './event-store';
import {
  EVENT_COUPONS_COLLECTION,
  EVENT_EXHIBITORS_COLLECTION,
  parseExhibitorCompany,
  parseAdvertiserPageStyle,
  parseExhibitorKind,
  parseIntroSections,
  type ExhibitorCompany,
  type ExhibitorIntroSection,
  type AdvertiserPageStyle,
  type ExhibitorKind,
} from './event-coupon';
import { parseLpPage, type ExhibitorLpPage } from './event-lp-page';
import { isHttpsUrl, type EventConfig } from './event';
import { findOrganizerByOwnerUid } from './organizers';
import { translateText } from './translate';

export const AD_PLACEMENTS_COLLECTION = 'adPlacements';

export const AD_CONTENT_LIMITS = {
  title: 40,
  text: 200,
  linkUrl: 500,
  couponTitle: 60,
  couponDescription: 500,
} as const;

// ─── 広告の内容と承認状態 ───

/** 広告に付けるクーポンの内容（掲載版・申請版で共通の形）。 */
export interface ShopAdCouponContent {
  title: string;
  description: string;
}

/** 広告1件の内容（掲載版・申請版で共通の形）。 */
export interface ShopAdContent {
  /** 広告画像の公開URL。未設定は null */
  imageUrl: string | null;
  title: string;
  text: string;
  /** 遷移先リンク（任意、https のみ） */
  linkUrl: string | null;
  /** 広告に付けるクーポン。付けない場合は null */
  coupon: ShopAdCouponContent | null;
}

/**
 * 出店者ドキュメントに持つ広告の状態。
 * - live: 掲載中の版。承認されるまで変わらない。
 * - pending: 承認待ちの版。広告主が保存するたびに差し替わる。
 * - couponId: 掲載版クーポンの実体（coupons/{couponId}）。最初に
 *   クーポン付きで承認されたときに発行し、以後は同じ実体を更新する。
 */
export interface ShopAd {
  live: ShopAdContent | null;
  pending: ShopAdContent | null;
  /** 申請日時（ISO）。枠の並び順（承認が早い順）には approvedAt を使う */
  pendingSubmittedAt: string | null;
  /** 掲載版が承認された日時（ISO）。公開一覧の並び順に使う */
  approvedAt: string | null;
  /** 最後に却下された日時（ISO）。広告主への表示用 */
  lastRejectedAt: string | null;
  /** 掲載版クーポンの実体ID。未発行は null */
  couponId: string | null;
}

export type ShopAdStatus = 'none' | 'pending' | 'live';

export function emptyShopAd(): ShopAd {
  return {
    live: null,
    pending: null,
    pendingSubmittedAt: null,
    approvedAt: null,
    lastRejectedAt: null,
    couponId: null,
  };
}

function readCouponContent(value: unknown): ShopAdCouponContent | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const title =
    typeof record.title === 'string'
      ? record.title.trim().slice(0, AD_CONTENT_LIMITS.couponTitle)
      : '';
  if (!title) return null;
  const description =
    typeof record.description === 'string'
      ? record.description.trim().slice(0, AD_CONTENT_LIMITS.couponDescription)
      : '';
  return { title, description };
}

function readAdContent(value: unknown): ShopAdContent | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const title =
    typeof record.title === 'string'
      ? record.title.trim().slice(0, AD_CONTENT_LIMITS.title)
      : '';
  if (!title) return null;
  const text =
    typeof record.text === 'string'
      ? record.text.trim().slice(0, AD_CONTENT_LIMITS.text)
      : '';
  const imageUrl =
    typeof record.imageUrl === 'string' && isHttpsUrl(record.imageUrl)
      ? record.imageUrl
      : null;
  const linkUrl =
    typeof record.linkUrl === 'string' && isHttpsUrl(record.linkUrl)
      ? record.linkUrl
      : null;
  return {
    imageUrl,
    title,
    text,
    linkUrl,
    coupon: readCouponContent(record.coupon),
  };
}

function readIsoOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** 保存済みの広告状態を防御的に読む（読み取り用。throw しない）。 */
export function parseShopAd(value: unknown): ShopAd {
  if (typeof value !== 'object' || value === null) return emptyShopAd();
  const record = value as Record<string, unknown>;
  return {
    live: readAdContent(record.live),
    pending: readAdContent(record.pending),
    pendingSubmittedAt: readIsoOrNull(record.pendingSubmittedAt),
    approvedAt: readIsoOrNull(record.approvedAt),
    lastRejectedAt: readIsoOrNull(record.lastRejectedAt),
    couponId:
      typeof record.couponId === 'string' && record.couponId
        ? record.couponId
        : null,
  };
}

/** 広告主・主催者向けの状態表示（申請中があれば申請中を優先して見せる）。 */
export function adStatusOf(ad: ShopAd): ShopAdStatus {
  if (ad.pending) return 'pending';
  if (ad.live) return 'live';
  return 'none';
}

export type ValidateAdContentResult =
  | { ok: true; value: ShopAdContent }
  | { ok: false; error: string };

/**
 * 広告内容の保存入力を検証して正規化する（書き込み用）。
 * タイトルは必須（最大40字）、本文は最大200字、画像とリンクは
 * 任意で https のみ。クーポンは任意で、付ける場合はタイトル必須。
 */
export function validateAdContentInput(raw: unknown): ValidateAdContentResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'リクエスト形式が不正です' };
  }
  const record = raw as Record<string, unknown>;
  const titleRaw = record.title === undefined ? '' : record.title;
  const textRaw = record.text === undefined ? '' : record.text;
  const imageRaw = record.imageUrl === undefined ? null : record.imageUrl;
  const linkRaw = record.linkUrl === undefined ? null : record.linkUrl;
  if (typeof titleRaw !== 'string' || typeof textRaw !== 'string') {
    return { ok: false, error: '広告の形式が不正です' };
  }
  if (
    (imageRaw !== null && typeof imageRaw !== 'string') ||
    (linkRaw !== null && typeof linkRaw !== 'string')
  ) {
    return { ok: false, error: '広告の形式が不正です' };
  }
  const title = titleRaw.trim();
  const text = textRaw.trim();
  const imageUrl = typeof imageRaw === 'string' ? imageRaw.trim() : null;
  const linkUrl = typeof linkRaw === 'string' ? linkRaw.trim() : null;
  if (!title) {
    return { ok: false, error: '広告のタイトルを入力してください' };
  }
  if (title.length > AD_CONTENT_LIMITS.title) {
    return {
      ok: false,
      error: `広告のタイトルは${AD_CONTENT_LIMITS.title}文字以内で入力してください`,
    };
  }
  if (text.length > AD_CONTENT_LIMITS.text) {
    return {
      ok: false,
      error: `広告の本文は${AD_CONTENT_LIMITS.text}文字以内で入力してください`,
    };
  }
  if (imageUrl && !isHttpsUrl(imageUrl)) {
    return {
      ok: false,
      error: '広告の画像は https:// で始まる必要があります',
    };
  }
  if (linkUrl && !isHttpsUrl(linkUrl)) {
    return {
      ok: false,
      error: '広告のリンクは https:// で始まる必要があります',
    };
  }
  if (linkUrl && linkUrl.length > AD_CONTENT_LIMITS.linkUrl) {
    return {
      ok: false,
      error: `広告のリンクは${AD_CONTENT_LIMITS.linkUrl}文字以内で入力してください`,
    };
  }

  // クーポン（任意）: 付ける場合はタイトル必須・説明は任意。
  let coupon: ShopAdCouponContent | null = null;
  if (record.coupon !== undefined && record.coupon !== null) {
    if (typeof record.coupon !== 'object') {
      return { ok: false, error: 'クーポンの形式が不正です' };
    }
    const couponRecord = record.coupon as Record<string, unknown>;
    const couponTitleRaw =
      couponRecord.title === undefined ? '' : couponRecord.title;
    const couponDescRaw =
      couponRecord.description === undefined ? '' : couponRecord.description;
    if (typeof couponTitleRaw !== 'string' || typeof couponDescRaw !== 'string') {
      return { ok: false, error: 'クーポンの形式が不正です' };
    }
    const couponTitle = couponTitleRaw.trim();
    const couponDescription = couponDescRaw.trim();
    if (!couponTitle) {
      return { ok: false, error: 'クーポンのタイトルを入力してください' };
    }
    if (couponTitle.length > AD_CONTENT_LIMITS.couponTitle) {
      return {
        ok: false,
        error: `クーポンのタイトルは${AD_CONTENT_LIMITS.couponTitle}文字以内で入力してください`,
      };
    }
    if (couponDescription.length > AD_CONTENT_LIMITS.couponDescription) {
      return {
        ok: false,
        error: `クーポンの説明は${AD_CONTENT_LIMITS.couponDescription}文字以内で入力してください`,
      };
    }
    coupon = { title: couponTitle, description: couponDescription };
  }

  return {
    ok: true,
    value: {
      imageUrl: imageUrl || null,
      title,
      text,
      linkUrl: linkUrl || null,
      coupon,
    },
  };
}

// ─── 純粋関数: 承認の状態遷移 ───

/**
 * 広告主の保存（申請）: pending を新しい内容で差し替える。
 * live は承認されるまで一切変わらない。クーポンも同じ扱い。
 */
export function submitAdTransition(
  current: ShopAd,
  content: ShopAdContent,
  nowIso: string,
): ShopAd {
  return {
    ...current,
    pending: content,
    pendingSubmittedAt: nowIso,
  };
}

/**
 * 主催者の承認: pending を live に繰り上げる。
 * pending が無ければ null（承認できるものが無い）。
 */
export function approveAdTransition(
  current: ShopAd,
  nowIso: string,
): ShopAd | null {
  if (!current.pending) return null;
  return {
    ...current,
    live: current.pending,
    pending: null,
    pendingSubmittedAt: null,
    approvedAt: nowIso,
  };
}

/**
 * 主催者の却下: pending を破棄する。live はそのまま残る。
 * pending が無ければ null。
 */
export function rejectAdTransition(
  current: ShopAd,
  nowIso: string,
): ShopAd | null {
  if (!current.pending) return null;
  return {
    ...current,
    pending: null,
    pendingSubmittedAt: null,
    lastRejectedAt: nowIso,
  };
}

// ─── 純粋関数: 掲載可否と公開一覧の選定 ───

/** 広告の入金状態（町おこしの adPlacements と同じ値域）。 */
export type AdPlacementStatus =
  | 'active' // 入金確認済み・掲載可
  | 'past_due' // （将来の Stripe 化用に予約。v1 の手動確認では使わない）
  | 'canceled' // 掲載終了（入金取消）
  | 'unpaid'; // 未入金

export function parseAdPlacementStatus(value: unknown): AdPlacementStatus {
  return value === 'active' || value === 'past_due' || value === 'canceled'
    ? value
    : 'unpaid';
}

/** 入金状態が「掲載可」かどうか。 */
export function isAdPaidForStatus(status: AdPlacementStatus): boolean {
  return status === 'active' || status === 'past_due';
}

/**
 * その広告を公開してよいかどうか（純粋関数）。
 * - 広告が無効、または料金が未設定なら出さない。
 * - 料金 0（無料）の間は課金を一切見ない（承認だけでよい）。
 * - 有料の間は入金状態が active / past_due のものだけ。
 */
export function isAdEligible(input: {
  adsEnabled: boolean;
  adsPrice: number | null;
  paymentStatus: AdPlacementStatus | null;
}): boolean {
  if (!input.adsEnabled) return false;
  if (input.adsPrice === null) return false;
  if (input.adsPrice === 0) return true;
  if (!input.paymentStatus) return false;
  return isAdPaidForStatus(input.paymentStatus);
}

/** 公開ページに返す広告1件。 */
export interface PublicAd {
  exhibitorId: string;
  advertiserName: string;
  /** アカウントの種類（参加店／広告主） */
  kind: ExhibitorKind;
  imageUrl: string | null;
  title: string;
  text: string;
  linkUrl: string | null;
  /** 掲載中のクーポン（実体が有効な間だけ）。無ければ null */
  coupon: { id: string; title: string; description: string } | null;
  /**
   * 広告主の会社情報（会社概要・URL・メール・電話番号）。
   * 広告主ページにそのまま出す（電話番号も標準の表示項目）。
   */
  company: ExhibitorCompany;
  /** お店・広告主ページの紹介セクション（画像＋文章）。 */
  introSections: ExhibitorIntroSection[];
  /** 広告主ページの形（ベーシック／LP風）。LP風は動き付きで出す。 */
  pageStyle: AdvertiserPageStyle;
  /** LP風ページのスロット（lib/event-lp-page.ts）。未設定は null。 */
  lpPage: ExhibitorLpPage | null;
}

export interface PublicAdCandidate {
  exhibitorId: string;
  advertiserName: string;
  kind: ExhibitorKind;
  ad: ShopAd;
  /** 広告主の会社情報（公開用）。 */
  company: ExhibitorCompany;
  /** 紹介セクション（公開用）。 */
  introSections: ExhibitorIntroSection[];
  /** 広告主ページの形（公開用）。 */
  pageStyle: AdvertiserPageStyle;
  /** LP風ページのスロット（公開用）。未設定は null。 */
  lpPage: ExhibitorLpPage | null;
  /** 公開一覧に載る出店者かどうか（課金停止でない） */
  listed: boolean;
  paymentStatus: AdPlacementStatus | null;
  /** 掲載版クーポンの実体が有効かどうか（同期済みの active フラグ） */
  couponActive: boolean;
}

/**
 * 公開する広告を選ぶ（純粋関数）。
 * 掲載版（live）があり、出店者が公開対象で、掲載可否を通ったものだけを、
 * 承認が早い順に枠数まで返す。
 */
export function selectPublicAds(
  candidates: PublicAdCandidate[],
  event: Pick<EventConfig, 'adsEnabled' | 'adsPrice' | 'adsSlots'>,
): PublicAd[] {
  if (!event.adsEnabled) return [];
  return candidates
    .filter(
      (candidate) =>
        candidate.listed &&
        candidate.ad.live !== null &&
        isAdEligible({
          adsEnabled: event.adsEnabled,
          adsPrice: event.adsPrice,
          paymentStatus: candidate.paymentStatus,
        }),
    )
    .sort((a, b) => {
      const aAt = a.ad.approvedAt ?? '';
      const bAt = b.ad.approvedAt ?? '';
      if (aAt !== bAt) return aAt.localeCompare(bAt);
      return a.exhibitorId.localeCompare(b.exhibitorId);
    })
    .slice(0, Math.max(event.adsSlots, 0))
    .map((candidate) => ({
      exhibitorId: candidate.exhibitorId,
      advertiserName: candidate.advertiserName,
      kind: candidate.kind,
      imageUrl: candidate.ad.live!.imageUrl,
      title: candidate.ad.live!.title,
      text: candidate.ad.live!.text,
      linkUrl: candidate.ad.live!.linkUrl,
      company: candidate.company,
      introSections: candidate.introSections,
      pageStyle: candidate.pageStyle,
      lpPage: candidate.lpPage,
      coupon:
        candidate.ad.live!.coupon && candidate.ad.couponId && candidate.couponActive
          ? {
              id: candidate.ad.couponId,
              title: candidate.ad.live!.coupon.title,
              description: candidate.ad.live!.coupon.description,
            }
          : null,
    }));
}

// ─── Firestore: 広告の内容と承認 ───

function exhibitorRef(eventId: string, exhibitorId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId);
}

/** 自分の広告状態（未設定なら空の状態）。 */
export async function getShopAd(
  eventId: string,
  exhibitorId: string,
): Promise<ShopAd> {
  const snap = await exhibitorRef(eventId, exhibitorId).get();
  return parseShopAd(snap.data()?.ad);
}

export type SubmitShopAdResult =
  | { ok: true; ad: ShopAd }
  | { ok: false; status: number; error: string };

/** 広告主の保存（申請）。pending だけが差し替わり、live は変わらない。 */
export async function submitShopAd(
  eventId: string,
  exhibitorId: string,
  content: ShopAdContent,
): Promise<SubmitShopAdResult> {
  const ref = exhibitorRef(eventId, exhibitorId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '出店者が見つかりません' };
  }
  const next = submitAdTransition(
    parseShopAd(snap.data()?.ad),
    content,
    new Date().toISOString(),
  );
  await ref.update({ ad: next });
  return { ok: true, ad: next };
}

export type ReviewShopAdResult =
  | { ok: true; ad: ShopAd }
  | { ok: false; status: number; error: string };

/** 主催者の承認。申請中が無ければ 409。承認後にクーポン実体を同期する。 */
export async function approveShopAd(
  eventId: string,
  exhibitorId: string,
): Promise<ReviewShopAdResult> {
  const ref = exhibitorRef(eventId, exhibitorId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '出店者が見つかりません' };
  }
  const next = approveAdTransition(
    parseShopAd(snap.data()?.ad),
    new Date().toISOString(),
  );
  if (!next) {
    return { ok: false, status: 409, error: '承認待ちの広告がありません' };
  }
  await ref.update({ ad: next });
  await syncAdCoupon(eventId, exhibitorId);
  return { ok: true, ad: next };
}

/** 主催者の却下。申請中が無ければ 409。掲載版はそのまま残る。 */
export async function rejectShopAd(
  eventId: string,
  exhibitorId: string,
): Promise<ReviewShopAdResult> {
  const ref = exhibitorRef(eventId, exhibitorId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '出店者が見つかりません' };
  }
  const next = rejectAdTransition(
    parseShopAd(snap.data()?.ad),
    new Date().toISOString(),
  );
  if (!next) {
    return { ok: false, status: 409, error: '承認待ちの広告がありません' };
  }
  await ref.update({ ad: next });
  return { ok: true, ad: next };
}

// ─── Firestore: 入金記録（adPlacements） ───

export interface AdPlacement {
  exhibitorId: string;
  status: AdPlacementStatus;
  /** 入金確認時点の料金（円）。料金変更後もこの金額のまま */
  monthlyAmount: number;
  /** 主催者が入金を確認した日時（ISO）。未確認は null */
  paidAt: string | null;
  /** 入金確認のメモ（任意・主催者の記録用） */
  paidNote: string | null;
  /**
   * 入金の経路。'manual' = 主催者の手動入金確認、'stripe' = Stripe
   * 支払い完了（広告主応募）。課金集計で手動分だけを足し、Stripe 分は
   * 店舗課金の支払い記録側で数える（二重計上防止）。旧レコードは null。
   */
  paymentSource: 'manual' | 'stripe' | null;
  /**
   * 発行済みの Stripe 支払いページ URL（広告主への支払いリンク発行）。
   * 未発行・入金確認後は null。再発行で上書きされる。
   */
  checkoutUrl: string | null;
  /** 発行した Checkout セッションID（Webhook の突合用）。 */
  checkoutSessionId: string | null;
  /** 支払いリンクを発行した日時（ISO）。 */
  checkoutIssuedAt: string | null;
  updatedAt: string;
}

function adPlacementRef(eventId: string, exhibitorId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(AD_PLACEMENTS_COLLECTION)
    .doc(exhibitorId);
}

function toAdPlacement(
  exhibitorId: string,
  data: FirebaseFirestore.DocumentData,
): AdPlacement {
  return {
    exhibitorId,
    status: parseAdPlacementStatus(data.status),
    monthlyAmount:
      typeof data.monthlyAmount === 'number' ? data.monthlyAmount : 0,
    paidAt: typeof data.paidAt === 'string' && data.paidAt ? data.paidAt : null,
    paidNote:
      typeof data.paidNote === 'string' && data.paidNote ? data.paidNote : null,
    paymentSource:
      data.paymentSource === 'manual' || data.paymentSource === 'stripe'
        ? data.paymentSource
        : null,
    checkoutUrl:
      typeof data.checkoutUrl === 'string' && data.checkoutUrl
        ? data.checkoutUrl
        : null,
    checkoutSessionId:
      typeof data.checkoutSessionId === 'string' && data.checkoutSessionId
        ? data.checkoutSessionId
        : null,
    checkoutIssuedAt:
      typeof data.checkoutIssuedAt === 'string' && data.checkoutIssuedAt
        ? data.checkoutIssuedAt
        : null,
    updatedAt:
      typeof data.updatedAt === 'string'
        ? data.updatedAt
        : (data.updatedAt?.toDate?.().toISOString() ?? ''),
  };
}

export async function getAdPlacement(
  eventId: string,
  exhibitorId: string,
): Promise<AdPlacement | null> {
  const snap = await adPlacementRef(eventId, exhibitorId).get();
  if (!snap.exists) return null;
  return toAdPlacement(exhibitorId, snap.data()!);
}

export async function listAdPlacements(
  eventId: string,
): Promise<Map<string, AdPlacement>> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(AD_PLACEMENTS_COLLECTION)
    .get();
  const placements = new Map<string, AdPlacement>();
  for (const doc of snap.docs) {
    placements.set(doc.id, toAdPlacement(doc.id, doc.data()));
  }
  return placements;
}

export type AdPaymentAction = 'paid' | 'unpaid' | 'canceled';

export type SetAdPaymentResult =
  | { ok: true; placement: AdPlacement }
  | { ok: false; status: number; error: string };

/**
 * 主催者の入金確認（手動記録）。
 * - 'paid': 入金を確認したとして status を active にし、確認日時と
 *   その時点の料金・メモを記録する。有料の広告はこの時点で初めて
 *   掲載可否を通る（承認済みなら即掲載され、クーポンも有効化される）。
 * - 'unpaid': 未入金に戻す。'canceled': 掲載を終了する。
 * どちらも掲載可否が落ちるため、クーポン実体は無効化される。
 */
export async function setAdPayment(
  eventId: string,
  exhibitorId: string,
  action: AdPaymentAction,
  note?: string | null,
  options?: { source?: 'manual' | 'stripe' },
): Promise<SetAdPaymentResult> {
  const exhibitorSnap = await exhibitorRef(eventId, exhibitorId).get();
  if (!exhibitorSnap.exists) {
    return { ok: false, status: 404, error: '出店者が見つかりません' };
  }
  const event = await getEvent(eventId);
  const nowIso = new Date().toISOString();
  // 入金状態が確定したら、発行済みの支払いリンク表示は落とす
  // （支払い済みのリンクや、未入金に戻した後の古いリンクを出さない）。
  const fields: Record<string, unknown> = {
    updatedAt: nowIso,
    checkoutUrl: null,
    checkoutSessionId: null,
    checkoutIssuedAt: null,
  };
  if (action === 'paid') {
    fields.status = 'active';
    fields.monthlyAmount = event?.adsPrice ?? 0;
    fields.paidAt = nowIso;
    fields.paidNote = note?.trim() ? note.trim().slice(0, 200) : null;
    fields.paymentSource = options?.source ?? 'manual';
  } else if (action === 'unpaid') {
    fields.status = 'unpaid';
    fields.paidAt = null;
    fields.paidNote = null;
    fields.paymentSource = null;
  } else {
    fields.status = 'canceled';
  }
  await adPlacementRef(eventId, exhibitorId).set(fields, { merge: true });
  const placement = await getAdPlacement(eventId, exhibitorId);
  await syncAdCoupon(eventId, exhibitorId);
  return { ok: true, placement: placement! };
}

/**
 * 発行した Stripe 支払いリンクを入金記録に残す（表示と Webhook 突合用）。
 * 入金状態そのものは変えない。再発行では上書きされ、古いセッションで
 * 支払われても突合しない（新しいリンクでの支払いだけを数える）。
 */
export async function recordAdPaymentLink(
  eventId: string,
  exhibitorId: string,
  link: { checkoutUrl: string; checkoutSessionId: string },
): Promise<AdPlacement> {
  const nowIso = new Date().toISOString();
  await adPlacementRef(eventId, exhibitorId).set(
    {
      checkoutUrl: link.checkoutUrl,
      checkoutSessionId: link.checkoutSessionId,
      checkoutIssuedAt: nowIso,
      updatedAt: nowIso,
    },
    { merge: true },
  );
  return (await getAdPlacement(eventId, exhibitorId))!;
}

// ─── クーポン実体の同期 ───

/**
 * 掲載状態に合わせて、広告クーポンの実体（coupons/{couponId}）を同期する。
 * - 掲載可（承認済み live にクーポンがあり、掲載可否を通る）:
 *   実体が無ければ発行し（イベント全体のクーポン上限の範囲内）、
 *   内容を掲載版に合わせて有効化する。
 * - それ以外: 実体があれば無効化する（取得済みの記録は残る。
 *   無効なクーポンは取得・消込できない、通常のクーポンと同じ扱い）。
 * 申請版（pending）の内容はここでは一切見ない: 公開中のクーポンは
 * 承認されるまで変わらない。
 */
export async function syncAdCoupon(
  eventId: string,
  exhibitorId: string,
): Promise<void> {
  const event = await getEvent(eventId);
  if (!event) return;
  const exhibitorSnap = await exhibitorRef(eventId, exhibitorId).get();
  if (!exhibitorSnap.exists) return;
  const exhibitorData = exhibitorSnap.data()!;
  const ad = parseShopAd(exhibitorData.ad);
  const placement = await getAdPlacement(eventId, exhibitorId);
  const published =
    ad.live !== null &&
    isAdEligible({
      adsEnabled: event.adsEnabled,
      adsPrice: event.adsPrice,
      paymentStatus: placement?.status ?? null,
    });
  const wanted = published ? ad.live!.coupon : null;

  const couponsRef = db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_COUPONS_COLLECTION);

  if (!wanted) {
    if (ad.couponId) {
      const couponRef = couponsRef.doc(ad.couponId);
      const couponSnap = await couponRef.get();
      if (couponSnap.exists && couponSnap.data()?.active !== false) {
        await couponRef.update({ active: false });
      }
    }
    return;
  }

  const exhibitorName = String(exhibitorData.name ?? '');
  const [titleI18n, descriptionI18n] = await Promise.all([
    translateText(wanted.title),
    translateText(wanted.description),
  ]);

  if (ad.couponId) {
    const couponRef = couponsRef.doc(ad.couponId);
    const couponSnap = await couponRef.get();
    if (couponSnap.exists) {
      await couponRef.update({
        exhibitorName,
        title: wanted.title,
        description: wanted.description,
        titleI18n,
        descriptionI18n,
        active: true,
      });
      return;
    }
    // 実体が消えている場合は発行し直す（couponId は下で付け替える）。
  }

  // 新規発行: イベント全体のクーポン上限を超える場合は発行しない
  // （広告自体の掲載は妨げない。クーポンだけが出ない状態になる）。
  const countSnap = await couponsRef.count().get();
  if (countSnap.data().count >= event.couponCap) {
    console.warn(
      `ad coupon skipped (cap reached): event=${eventId} exhibitor=${exhibitorId}`,
    );
    return;
  }
  const ref = couponsRef.doc();
  await ref.set({
    id: ref.id,
    exhibitorId,
    exhibitorName,
    title: wanted.title,
    description: wanted.description,
    titleI18n,
    descriptionI18n,
    keywords: [],
    active: true,
    createdAt: FieldValue.serverTimestamp(),
  });
  await exhibitorRef(eventId, exhibitorId).update({
    ad: { ...ad, couponId: ref.id },
  });
}

// ─── 管理画面・公開の一覧 ───

export interface AdminAdEntry {
  exhibitorId: string;
  shopName: string;
  /** アカウントの種類（出店者／広告主） */
  kind: ExhibitorKind;
  ad: ShopAd;
  placement: AdPlacement | null;
  /** いま公開ページに出ているかどうか（枠数の制限は含まない） */
  published: boolean;
}

/**
 * 管理画面用: 広告を持つ出店者の一覧。
 * 申請中（古い順）を先に、次に掲載中、最後にそれ以外を並べる。
 */
export async function listAdsForAdmin(
  eventId: string,
): Promise<AdminAdEntry[]> {
  const event = await getEvent(eventId);
  const [snap, placements] = await Promise.all([
    db
      .collection('events')
      .doc(eventId)
      .collection(EVENT_EXHIBITORS_COLLECTION)
      .get(),
    listAdPlacements(eventId),
  ]);
  const entries: AdminAdEntry[] = [];
  for (const doc of snap.docs) {
    const ad = parseShopAd(doc.data().ad);
    if (!ad.live && !ad.pending) continue;
    const placement = placements.get(doc.id) ?? null;
    entries.push({
      exhibitorId: doc.id,
      shopName: String(doc.data().name ?? ''),
      kind: parseExhibitorKind(doc.data().kind),
      ad,
      placement,
      published:
        ad.live !== null &&
        isAdEligible({
          adsEnabled: event?.adsEnabled ?? false,
          adsPrice: event?.adsPrice ?? null,
          paymentStatus: placement?.status ?? null,
        }),
    });
  }
  const rank = (entry: AdminAdEntry): number =>
    entry.ad.pending ? 0 : entry.ad.live ? 1 : 2;
  return entries.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const aAt = a.ad.pendingSubmittedAt ?? a.ad.approvedAt ?? '';
    const bAt = b.ad.pendingSubmittedAt ?? b.ad.approvedAt ?? '';
    if (aAt !== bAt) return aAt.localeCompare(bAt);
    return a.shopName.localeCompare(b.shopName, 'ja');
  });
}

/**
 * 広告枠が実際に効くかどうかの判定（純粋関数・テスト対象）。
 * イベント側の広告オン／オフ（adsEnabled）と、契約側の広告オプション
 * （adsOptionEnabled）の両方がそろって初めて広告が効く。
 * ゲートは API／画面の層で行い、このファイルの選定ロジック
 * （selectPublicAds 等）自体は変えない。
 */
export function effectiveAdsEnabled(input: {
  adsEnabled: boolean;
  adsOptionEnabled: boolean;
}): boolean {
  return input.adsEnabled && input.adsOptionEnabled;
}

/**
 * イベントの所有者（ownerUid）から、契約側の広告オプションが
 * 有効かどうかを引く。契約者でない／オプション OFF なら false。
 */
export async function isAdsOptionEnabledForEvent(
  event: Pick<EventConfig, 'ownerUid'>,
): Promise<boolean> {
  const organizer = await findOrganizerByOwnerUid(event.ownerUid);
  return organizer?.adsOptionEnabled === true;
}

/**
 * 公開用の広告一覧（広告ページ向け）。
 * 選定は selectPublicAds（承認が早い順に枠数まで）。
 */
export async function listPublicAds(eventId: string): Promise<PublicAd[]> {
  const event = await getEvent(eventId);
  if (!event || !event.adsEnabled) return [];
  const [exhibitorsSnap, placements] = await Promise.all([
    db
      .collection('events')
      .doc(eventId)
      .collection(EVENT_EXHIBITORS_COLLECTION)
      .get(),
    listAdPlacements(eventId),
  ]);
  // 掲載版クーポンの実体の有効状態をまとめて引く。
  const couponActive = new Map<string, boolean>();
  const couponIds = exhibitorsSnap.docs
    .map((doc) => parseShopAd(doc.data().ad).couponId)
    .filter((id): id is string => id !== null);
  await Promise.all(
    couponIds.map(async (couponId) => {
      const snap = await db
        .collection('events')
        .doc(eventId)
        .collection(EVENT_COUPONS_COLLECTION)
        .doc(couponId)
        .get();
      couponActive.set(couponId, snap.exists && snap.data()?.active !== false);
    }),
  );
  const candidates: PublicAdCandidate[] = exhibitorsSnap.docs.map((doc) => {
    const ad = parseShopAd(doc.data().ad);
    const kind = parseExhibitorKind(doc.data().kind);
    return {
      exhibitorId: doc.id,
      advertiserName: String(doc.data().name ?? ''),
      kind,
      ad,
      company: parseExhibitorCompany(doc.data().company),
      introSections: parseIntroSections(doc.data().introSections, kind),
      pageStyle: parseAdvertiserPageStyle(doc.data().pageStyle),
      lpPage: parseLpPage(doc.data().lpPage, kind),
      listed: doc.data().billingSuspended !== true,
      paymentStatus: placements.get(doc.id)?.status ?? null,
      couponActive: ad.couponId
        ? (couponActive.get(ad.couponId) ?? false)
        : false,
    };
  });
  return selectPublicAds(candidates, event);
}

/**
 * 広告に紐づくクーポン実体のID一覧（公開中かどうかを問わない）。
 * 通常のクーポン一覧・取得APIが「広告クーポンは掲載中だけ出す」判定に使う。
 */
export async function listAdLinkedCouponIds(
  eventId: string,
): Promise<Set<string>> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .get();
  const ids = new Set<string>();
  for (const doc of snap.docs) {
    const couponId = parseShopAd(doc.data().ad).couponId;
    if (couponId) ids.add(couponId);
  }
  return ids;
}

/** いま掲載中の広告に紐づくクーポン実体のID一覧。 */
export async function listPublishedAdCouponIds(
  eventId: string,
): Promise<Set<string>> {
  const ads = await listPublicAds(eventId);
  const ids = new Set<string>();
  for (const ad of ads) {
    if (ad.coupon) ids.add(ad.coupon.id);
  }
  return ids;
}

export interface AdminAdvertiserEntry {
  exhibitorId: string;
  name: string;
  email: string | null;
  /** パスワード（アクセスコード）発行済みかどうか。出店者一覧のバッジと同じ。 */
  hasAccessCode: boolean;
  /** 広告主ページのトップ画像。未設定は null（編集フォームの初期値）。 */
  imageUrl: string | null;
  /** 広告主ページの紹介セクション（最大3段。編集フォームの初期値）。 */
  introSections: ExhibitorIntroSection[];
  /** 会社情報（編集フォームの初期値）。 */
  company: ExhibitorCompany;
  /** 広告主ページの形（ベーシック／LP風。一覧のバッジ表示用）。 */
  pageStyle: AdvertiserPageStyle;
  /** LP風ページのスロット（編集フォーム・プレビューの初期値）。未設定は null。 */
  lpPage: ExhibitorLpPage | null;
  /** 広告の状態（未申請 / 承認待ち / 掲載中・承認済み） */
  adStatus: ShopAdStatus;
  /** ログインできるかどうか（広告主応募の支払い待ちは false） */
  loginEnabled: boolean;
  /** 入金記録（広告未申請でも手動入金確認ができるよう一覧に含める） */
  placement: AdPlacement | null;
}

/**
 * 管理画面用: 広告主（kind 'advertiser'）の一覧。
 * 広告をまだ出していない広告主も含める（出店者一覧とは分ける）。
 */
export async function listAdvertisersForAdmin(
  eventId: string,
): Promise<AdminAdvertiserEntry[]> {
  const [snap, placements] = await Promise.all([
    db
      .collection('events')
      .doc(eventId)
      .collection(EVENT_EXHIBITORS_COLLECTION)
      .get(),
    listAdPlacements(eventId),
  ]);
  const entries: AdminAdvertiserEntry[] = [];
  for (const doc of snap.docs) {
    if (parseExhibitorKind(doc.data().kind) !== 'advertiser') continue;
    entries.push({
      exhibitorId: doc.id,
      name: String(doc.data().name ?? ''),
      email:
        typeof doc.data().email === 'string' && doc.data().email
          ? doc.data().email
          : null,
      hasAccessCode:
        typeof doc.data().accessCode === 'string' &&
        doc.data().accessCode.length > 0,
      imageUrl:
        typeof doc.data().imageUrl === 'string' && doc.data().imageUrl
          ? doc.data().imageUrl
          : null,
      introSections: parseIntroSections(doc.data().introSections, 'advertiser'),
      company: parseExhibitorCompany(doc.data().company),
      pageStyle: parseAdvertiserPageStyle(doc.data().pageStyle),
      lpPage: parseLpPage(doc.data().lpPage, 'advertiser'),
      adStatus: adStatusOf(parseShopAd(doc.data().ad)),
      loginEnabled: doc.data().loginEnabled !== false,
      placement: placements.get(doc.id) ?? null,
    });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}
