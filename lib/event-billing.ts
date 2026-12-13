// lib/event-billing.ts
// Push-taro 初詣 の出店者課金システム（別料金オプション）。
// 町おこしの店舗課金（同じ基盤）からの移植に、EVENT 用の差分を加えたもの:
// - 課金形態を発行時に選べる（月額サブスク / 一括払い）
// - 掲載停止の対象は参拝者向けクーポンカタログ（取得済みの消込は止めない）
// - イベント終了処理で、そのイベントのサブスクリプションを自動解約する
//
// 設計の柱:
// - データ元は Firestore のみ。このモジュールが課金の正を持つ。
// - 使うのは「主催者自身の Stripe」。主催者が自分の Stripe の
//   APIキー（シークレットキー）と Webhook シークレットを管理画面から
//   登録し、サーバー専用ドキュメント organizers/{contractId}/billing/stripe
//   にだけ保持する。キーの値は UI・API レスポンスに一切出さない。
// - Stripe の商品・価格は事前に作らない。出店者ごとの金額は主催者が決め、
//   決済のたびに金額を API で指定して Checkout セッションを作る。
// - 支払い状態は Stripe Webhook のローカル記録が正。Webhook が届かない
//   場合の保険として、課金・広告の読み取り時に Stripe へ突き合わせる
//   （lib/stripe-reconcile.ts）。突き合わせもこの Webhook 適用経路を
//   そのまま使うため、記録の形は Webhook だけの場合と変わらない。
// - 未払い確定で掲載停止: 出店者ドキュメントの billingSuspended
//   （lib/event-coupon.ts 参照）を立て、参拝者カタログから外す。
//   取得済みクーポンの消込には触れない。支払いが復旧したら自動で戻す。
// - このオプションは契約ごとに ON/OFF（organizers の
//   billingOptionEnabled）。OFF の契約では呼び出し側（API）が存在自体を
//   隠し、このモジュールの処理は動かない。
import Stripe from 'stripe';
import type { Firestore } from 'firebase-admin/firestore';
import { jstDateString } from './event';
import { getOrganizer, findOrganizerByOwnerUid, type Organizer } from './organizers';
import { getEvent, listEventsByOwner } from './event-store';
import {
  setExhibitorBillingSuspended,
  setExhibitorCouponPaid,
} from './event-coupon';
import { resolveAppOrigin } from './app-origin';
import {
  asConnectClient,
  cancelConnectSubscription,
  createConnectCheckout,
  createConnectClient,
  getConnectState,
  isConnectAvailable,
} from './stripe-connect';

export const SHOP_BILLINGS_COLLECTION = 'shopBillings';
export const BILLING_PAYMENTS_COLLECTION = 'billingPayments';
const BILLING_SETTINGS_SUBCOLLECTION = 'billing';
const BILLING_SETTINGS_DOC_ID = 'stripe';

/** 課金形態。発行時に主催者が選ぶ。 */
export type ShopBillingType = 'subscription' | 'one-time';

/** 出店者ごとの課金状態。 */
export type ShopBillingStatus =
  | 'none' // プラン未作成（または Checkout 未完了）
  | 'active' // 支払い済み（月額サブスクが回っている）
  | 'paid' // 支払い済み（一括払い）
  | 'past_due' // 支払い失敗・Stripe のリトライ中
  | 'suspended' // 未払い確定・返金で掲載停止中
  | 'canceled'; // 解約済み

export interface ShopBilling {
  exhibitorId: string;
  /** 課金形態。旧レコード（フィールド自体が無い）は 'subscription' 扱い */
  billingType: ShopBillingType;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /** 一括払いの支払い（PaymentIntent）の ID。返金の突合に使う */
  stripePaymentIntentId: string | null;
  /**
   * Stripe Connect 経路で発行した課金の接続アカウントID。
   * 解約などの後続操作で Stripe-Account ヘッダーに使う。
   * 従来経路（主催者自身のキー）では null。
   */
  stripeAccountId?: string | null;
  /** 金額（円）。subscription では月額、one-time では一括の金額 */
  amount: number;
  status: ShopBillingStatus;
  /** 現在の課金期間の終了（ISO文字列）。不明なら null */
  currentPeriodEnd: string | null;
  /** 出店者に渡す支払いページ（Checkout）の URL。発行時のみ */
  checkoutUrl: string | null;
  checkoutSessionId: string | null;
  /** 主催者が解約操作をした記録。Webhook の deleted で誤停止しないため */
  canceledByAdmin: boolean;
  updatedAt: string;
}

export interface BillingPaymentRecord {
  /** ドキュメントID = Stripe イベントID（冪等キー） */
  id: string;
  exhibitorId: string;
  /** 金額（円） */
  amount: number;
  status: 'paid' | 'failed';
  /** 支払いが完了した日時（ISO）。失敗時は null */
  paidAt: string | null;
  /** イベント発生日時（ISO） */
  occurredAt: string;
  stripeEventId: string;
  stripeInvoiceId: string | null;
  /**
   * 記録の出所。省略時は Stripe の支払い記録。'manual-ad' は広告の
   * 手動入金確認から集計・CSV 用に合成した行（Firestore には無い）。
   */
  source?: 'stripe' | 'manual-ad';
}

/** 広告の入金記録（adPlacements）のうち集計に使う形。 */
export interface ManualAdPlacementLike {
  exhibitorId: string;
  status: string;
  monthlyAmount: number;
  paidAt: string | null;
  paymentSource: 'manual' | 'stripe' | null;
}

/**
 * 広告の手動入金確認を、集計・CSV に足す支払い記録へ変換する（純粋関数）。
 * - 数えるのは paidAt があり金額が正で、未入金に戻されていないもの。
 *   掲載終了（canceled）でも入金自体はあったので数える。
 * - Stripe 経路（paymentSource 'stripe'）は店舗課金の支払い記録側で
 *   数えるため、ここでは足さない（二重計上防止）。
 * - 経路不明の旧レコードは、同じ出店者・同じ金額の Stripe 支払い記録が
 *   既にあれば応募時の Stripe 支払いとみなして足さない。
 */
export function manualAdPaymentRecords(
  placements: ManualAdPlacementLike[],
  existingPayments: BillingPaymentRecord[],
): BillingPaymentRecord[] {
  const stripePaidKeys = new Set(
    existingPayments
      .filter((payment) => payment.status === 'paid')
      .map((payment) => `${payment.exhibitorId}|${payment.amount}`),
  );
  const records: BillingPaymentRecord[] = [];
  for (const placement of placements) {
    if (!placement.paidAt || placement.monthlyAmount <= 0) continue;
    if (placement.status === 'unpaid') continue;
    if (placement.paymentSource === 'stripe') continue;
    if (
      placement.paymentSource === null &&
      stripePaidKeys.has(`${placement.exhibitorId}|${placement.monthlyAmount}`)
    ) {
      continue;
    }
    records.push({
      id: `manual-ad:${placement.exhibitorId}:${placement.paidAt}`,
      exhibitorId: placement.exhibitorId,
      amount: placement.monthlyAmount,
      status: 'paid',
      paidAt: placement.paidAt,
      occurredAt: placement.paidAt,
      stripeEventId: '',
      stripeInvoiceId: null,
      source: 'manual-ad',
    });
  }
  return records;
}

/** サーバー専用ドキュメントに保持する Stripe 設定（値は外に出さない）。 */
export interface StripeBillingSettings {
  secretKey: string;
  webhookSecret: string;
}

/** 設定の「保存済みかどうか」だけを表す状態（値は含まない）。 */
export interface StripeBillingSettingsState {
  secretKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
}

// ─── 純粋関数: 設定入力の検証 ───

export function isValidStripeSecretKey(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/.test(value.trim())
  );
}

export function isValidStripeWebhookSecret(value: unknown): boolean {
  return typeof value === 'string' && /^whsec_[A-Za-z0-9]{16,}$/.test(value.trim());
}

export type ParseBillingSettingsInputResult =
  | { ok: true; value: { secretKey?: string; webhookSecret?: string } }
  | { ok: false; error: string };

/**
 * Stripe 設定の保存入力を検証する。渡された項目だけを更新対象とし、
 * 未指定の項目は既存の値を維持する（片方だけの差し替えができる）。
 * 値は trim したものを保存する。どちらも無ければエラー。
 */
export function parseBillingSettingsInput(
  raw: unknown,
): ParseBillingSettingsInputResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'リクエスト形式が不正です' };
  }
  const source = raw as Record<string, unknown>;
  const value: { secretKey?: string; webhookSecret?: string } = {};
  if (source.secretKey !== undefined) {
    if (!isValidStripeSecretKey(source.secretKey)) {
      return {
        ok: false,
        error: 'APIキー（シークレットキー）の形式が不正です',
      };
    }
    value.secretKey = (source.secretKey as string).trim();
  }
  if (source.webhookSecret !== undefined) {
    if (!isValidStripeWebhookSecret(source.webhookSecret)) {
      return {
        ok: false,
        error: 'Webhookシークレットの形式が不正です（whsec_ で始まる値です）',
      };
    }
    value.webhookSecret = (source.webhookSecret as string).trim();
  }
  if (value.secretKey === undefined && value.webhookSecret === undefined) {
    return { ok: false, error: '保存する項目がありません' };
  }
  return { ok: true, value };
}

// ─── 純粋関数: 金額と課金形態の検証 ───

export const BILLING_AMOUNT_MIN = 50;
export const BILLING_AMOUNT_MAX = 10_000_000;

export type ParseBillingAmountResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

/** 出店者ごとの金額（円・整数）の入力検証。月額でも一括でも同じ範囲。 */
export function parseBillingAmount(raw: unknown): ParseBillingAmountResult {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    return { ok: false, error: '金額は円単位の整数で指定してください' };
  }
  if (raw < BILLING_AMOUNT_MIN || raw > BILLING_AMOUNT_MAX) {
    return {
      ok: false,
      error: `金額は${BILLING_AMOUNT_MIN}円から${BILLING_AMOUNT_MAX}円の間で指定してください`,
    };
  }
  return { ok: true, value: raw };
}

export type ParseBillingTypeResult =
  | { ok: true; value: ShopBillingType }
  | { ok: false; error: string };

/**
 * 課金形態の入力検証。未指定（undefined）は 'subscription'（従来形）。
 * それ以外の不正な値はエラーにする。
 */
export function parseBillingType(raw: unknown): ParseBillingTypeResult {
  if (raw === undefined || raw === 'subscription') {
    return { ok: true, value: 'subscription' };
  }
  if (raw === 'one-time') return { ok: true, value: 'one-time' };
  return {
    ok: false,
    error: '課金形態は subscription（月額）か one-time（一括）で指定してください',
  };
}

// ─── 純粋関数: JST の月キーと収支集計 ───

/** ISO文字列の属する JST の月キー（'YYYY-MM'）。解釈できなければ ''。 */
export function monthKeyJst(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return jstDateString(date).slice(0, 7);
}

/** 基準日（JST）の今月と先月の月キー。 */
export function currentAndPreviousMonthKeys(now: Date): {
  current: string;
  previous: string;
} {
  const current = jstDateString(now).slice(0, 7);
  const [year, month] = current.split('-').map(Number);
  const prev = new Date(Date.UTC(year, month - 2, 1));
  const previous = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
  return { current, previous };
}

export interface BillingMonthlySummary {
  currentMonthKey: string;
  currentMonthTotal: number;
  previousMonthKey: string;
  previousMonthTotal: number;
}

/**
 * 支払い記録から今月・先月（JST）の入金合計を出す。
 * 数えるのは支払い完了（paid）だけ。月は paidAt（無ければ occurredAt）
 * の JST 月で判定する。
 */
export function summarizePaymentsByMonth(
  payments: Array<
    Pick<BillingPaymentRecord, 'amount' | 'status' | 'paidAt' | 'occurredAt'>
  >,
  now: Date,
): BillingMonthlySummary {
  const { current, previous } = currentAndPreviousMonthKeys(now);
  let currentMonthTotal = 0;
  let previousMonthTotal = 0;
  for (const payment of payments) {
    if (payment.status !== 'paid') continue;
    const key = monthKeyJst(payment.paidAt ?? payment.occurredAt);
    if (key === current) currentMonthTotal += payment.amount;
    else if (key === previous) previousMonthTotal += payment.amount;
  }
  return {
    currentMonthKey: current,
    currentMonthTotal,
    previousMonthKey: previous,
    previousMonthTotal,
  };
}

// ─── 純粋関数: Stripe Webhook イベント → ローカルへの効果 ───

/**
 * Webhook イベントの最小構造（テスト容易性のため Stripe 型に依存しない）。
 * Stripe.Event は構造的にこれを満たす。
 */
export interface StripeWebhookEventLike {
  id: string;
  type: string;
  created?: number;
  data: { object: Record<string, unknown> };
}

export interface BillingPaymentDraft {
  amount: number;
  status: 'paid' | 'failed';
  invoiceId: string | null;
  paidAt: string | null;
}

export interface StripeWebhookEffect {
  subscriptionId: string | null;
  customerId: string | null;
  /** 一括払いの PaymentIntent ID（返金の突合用） */
  paymentIntentId: string | null;
  /** Checkout / サブスクリプションの metadata から得た所属（無ければ null） */
  metadataEventId: string | null;
  metadataExhibitorId: string | null;
  billingPatch: {
    status?: ShopBillingStatus;
    currentPeriodEnd?: string | null;
    stripeSubscriptionId?: string;
    stripeCustomerId?: string;
    stripePaymentIntentId?: string;
  };
  /** null = 掲載状態に触らない / true = 掲載停止 / false = 掲載に復旧 */
  suspend: boolean | null;
  payment: BillingPaymentDraft | null;
  /**
   * true の場合、この効果は一括払い（one-time）の課金レコードにだけ
   * 適用する（返金は月額サブスクの支払いには適用しない）。
   */
  oneTimeOnly: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** customer は文字列 ID のことも、展開されたオブジェクトのこともある。 */
function customerIdOf(value: unknown): string | null {
  if (typeof value === 'string') return value || null;
  const record = asRecord(value);
  return record ? stringOrNull(record.id) : null;
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function unixToIso(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return new Date(value * 1000).toISOString();
}

function metadataString(
  metadata: Record<string, unknown> | null,
  key: string,
): string | null {
  return metadata ? stringOrNull(metadata[key]) : null;
}

/** 請求書からサブスクリプションIDを引く（旧API形式と現行形式の両対応）。 */
function subscriptionIdFromInvoice(invoice: Record<string, unknown>): string | null {
  const direct = stringOrNull(invoice.subscription);
  if (direct) return direct;
  const parent = asRecord(invoice.parent);
  const details = parent ? asRecord(parent.subscription_details) : null;
  return details ? stringOrNull(details.subscription) : null;
}

function metadataFromInvoice(
  invoice: Record<string, unknown>,
): Record<string, unknown> | null {
  const parent = asRecord(invoice.parent);
  const details = parent ? asRecord(parent.subscription_details) : null;
  const fromDetails = details ? asRecord(details.metadata) : null;
  if (fromDetails) return fromDetails;
  return asRecord(invoice.metadata);
}

/** 請求書の対象期間の終わり（最初の明細の period.end）。 */
function periodEndFromInvoice(invoice: Record<string, unknown>): string | null {
  const lines = asRecord(invoice.lines);
  const data = lines && Array.isArray(lines.data) ? lines.data : [];
  for (const line of data) {
    const period = asRecord(asRecord(line)?.period);
    const iso = period ? unixToIso(period.end) : null;
    if (iso) return iso;
  }
  return null;
}

/** サブスクリプションの現在の期間終了（旧形式・現行形式の両対応）。 */
function periodEndFromSubscription(
  subscription: Record<string, unknown>,
): string | null {
  const direct = unixToIso(subscription.current_period_end);
  if (direct) return direct;
  const items = asRecord(subscription.items);
  const data = items && Array.isArray(items.data) ? items.data : [];
  for (const item of data) {
    const iso = unixToIso(asRecord(item)?.current_period_end);
    if (iso) return iso;
  }
  return null;
}

/**
 * Stripe のサブスクリプション状態 → ローカルの状態と掲載への効果。
 * - active / trialing: 支払いが回っている → active・掲載に復旧
 * - past_due: リトライ中 → past_due（まだ停止しない）
 * - unpaid: リトライ尽きて未払い確定 → suspended・掲載停止
 * - canceled / incomplete_expired: 終了 → canceled・掲載停止
 * - incomplete: 初回支払い未完了 → none（掲載には触らない）
 * - paused: 課金一時停止 → past_due 扱い（停止まではしない）
 * 未知の状態は null（何もしない）。
 */
export function shopBillingTransitionForSubscriptionStatus(
  stripeStatus: unknown,
): { status: ShopBillingStatus; suspend: boolean | null } | null {
  switch (stripeStatus) {
    case 'active':
    case 'trialing':
      return { status: 'active', suspend: false };
    case 'past_due':
    case 'paused':
      return { status: 'past_due', suspend: null };
    case 'unpaid':
      return { status: 'suspended', suspend: true };
    case 'canceled':
    case 'incomplete_expired':
      return { status: 'canceled', suspend: true };
    case 'incomplete':
      return { status: 'none', suspend: null };
    default:
      return null;
  }
}

/**
 * Webhook イベントを、ローカル記録への効果（課金レコードの更新・掲載の
 * 停止/復旧・支払い記録）に変換する。対象外のイベントは null。
 */
export function effectFromStripeEvent(
  event: StripeWebhookEventLike,
): StripeWebhookEffect | null {
  const object = asRecord(event.data?.object) ?? {};
  const occurredAt =
    unixToIso(event.created) ?? new Date().toISOString();

  switch (event.type) {
    case 'checkout.session.completed': {
      const metadata =
        asRecord(object.metadata) ??
        asRecord(asRecord(object.subscription_details)?.metadata);
      const customerId = customerIdOf(object.customer);
      if (object.mode === 'subscription') {
        const subscriptionId = stringOrNull(object.subscription);
        return {
          subscriptionId,
          customerId,
          paymentIntentId: null,
          metadataEventId: metadataString(metadata, 'eventId'),
          metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
          billingPatch: {
            ...(subscriptionId ? { stripeSubscriptionId: subscriptionId } : {}),
            ...(customerId ? { stripeCustomerId: customerId } : {}),
          },
          suspend: null,
          payment: null,
          oneTimeOnly: false,
        };
      }
      if (object.mode === 'payment') {
        // 一括払い。支払いが確定（paid）していたら支払い済みにし、
        // 支払い記録も残す。未確定（非同期決済の保留など）は ID の
        // 紐づけだけを行い、状態は動かさない。
        const paymentIntentId = stringOrNull(object.payment_intent);
        const isPaid =
          object.payment_status === 'paid' ||
          object.payment_status === 'no_payment_required';
        return {
          subscriptionId: null,
          customerId,
          paymentIntentId,
          metadataEventId: metadataString(metadata, 'eventId'),
          metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
          billingPatch: {
            ...(customerId ? { stripeCustomerId: customerId } : {}),
            ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
            ...(isPaid ? { status: 'paid' as ShopBillingStatus } : {}),
          },
          suspend: isPaid ? false : null,
          payment: isPaid
            ? {
                amount: numberOrZero(object.amount_total),
                status: 'paid',
                invoiceId: null,
                paidAt: occurredAt,
              }
            : null,
          oneTimeOnly: false,
        };
      }
      return null;
    }
    case 'charge.refunded': {
      // 全額返金だけを対象にする（部分返金では掲載を止めない）。
      // 返金で掲載を止めるのは一括払いだけ（適用側で形態を確認する）。
      if (object.refunded !== true) return null;
      const metadata = asRecord(object.metadata);
      return {
        subscriptionId: null,
        customerId: customerIdOf(object.customer),
        paymentIntentId: stringOrNull(object.payment_intent),
        metadataEventId: metadataString(metadata, 'eventId'),
        metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
        billingPatch: { status: 'suspended' },
        suspend: true,
        payment: null,
        oneTimeOnly: true,
      };
    }
    case 'invoice.paid': {
      const metadata = metadataFromInvoice(object);
      return {
        subscriptionId: subscriptionIdFromInvoice(object),
        customerId: customerIdOf(object.customer),
        paymentIntentId: null,
        metadataEventId: metadataString(metadata, 'eventId'),
        metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
        billingPatch: {
          status: 'active',
          currentPeriodEnd: periodEndFromInvoice(object),
        },
        suspend: false,
        payment: {
          amount: numberOrZero(object.amount_paid),
          status: 'paid',
          invoiceId: stringOrNull(object.id),
          paidAt:
            unixToIso(asRecord(object.status_transitions)?.paid_at) ??
            occurredAt,
        },
        oneTimeOnly: false,
      };
    }
    case 'invoice.payment_failed': {
      const metadata = metadataFromInvoice(object);
      return {
        subscriptionId: subscriptionIdFromInvoice(object),
        customerId: customerIdOf(object.customer),
        paymentIntentId: null,
        metadataEventId: metadataString(metadata, 'eventId'),
        metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
        // Stripe のリトライを尊重し、この時点では停止しない。
        billingPatch: { status: 'past_due' },
        suspend: null,
        payment: {
          amount: numberOrZero(object.amount_due),
          status: 'failed',
          invoiceId: stringOrNull(object.id),
          paidAt: null,
        },
        oneTimeOnly: false,
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const transition = shopBillingTransitionForSubscriptionStatus(object.status);
      if (!transition) return null;
      const metadata = asRecord(object.metadata);
      return {
        subscriptionId: stringOrNull(object.id),
        customerId: customerIdOf(object.customer),
        paymentIntentId: null,
        metadataEventId: metadataString(metadata, 'eventId'),
        metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
        billingPatch: {
          status: transition.status,
          currentPeriodEnd: periodEndFromSubscription(object),
        },
        suspend: transition.suspend,
        payment: null,
        oneTimeOnly: false,
      };
    }
    case 'customer.subscription.deleted': {
      const metadata = asRecord(object.metadata);
      return {
        subscriptionId: stringOrNull(object.id),
        customerId: customerIdOf(object.customer),
        paymentIntentId: null,
        metadataEventId: metadataString(metadata, 'eventId'),
        metadataExhibitorId: metadataString(metadata, 'exhibitorId'),
        billingPatch: { status: 'canceled', currentPeriodEnd: null },
        suspend: true,
        payment: null,
        oneTimeOnly: false,
      };
    }
    default:
      return null;
  }
}

// ─── Stripe クライアント ───

/** 主催者の保存キーから Stripe クライアントを作る。 */
export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey);
}

/**
 * Webhook の署名検証。生ボディと stripe-signature ヘッダで検証し、
 * 不正なら throw する（呼び出し側が 400 を返す）。
 */
export function verifyStripeWebhookEvent(
  secretKey: string,
  webhookSecret: string,
  rawBody: string,
  signature: string,
): Stripe.Event {
  return createStripeClient(secretKey).webhooks.constructEvent(
    rawBody,
    signature,
    webhookSecret,
  );
}

// ─── Firestore: Stripe 設定（サーバー専用） ───

function stripeSettingsRef(db: Firestore, contractId: string) {
  return db
    .collection('organizers')
    .doc(contractId)
    .collection(BILLING_SETTINGS_SUBCOLLECTION)
    .doc(BILLING_SETTINGS_DOC_ID);
}

/**
 * 保存済みの Stripe 設定を読む。キーと Webhook シークレットの両方が
 * 揃っていなければ null（未完了）。返す値はサーバー内でのみ使うこと。
 */
export async function getStripeBillingSettings(
  db: Firestore,
  contractId: string,
): Promise<StripeBillingSettings | null> {
  const snap = await stripeSettingsRef(db, contractId).get();
  if (!snap.exists) return null;
  const secretKey = snap.data()?.secretKey;
  const webhookSecret = snap.data()?.webhookSecret;
  if (typeof secretKey !== 'string' || !secretKey) return null;
  if (typeof webhookSecret !== 'string' || !webhookSecret) return null;
  return { secretKey, webhookSecret };
}

/** 設定の保存状態だけを読む（値は返さない）。 */
export async function getStripeBillingSettingsState(
  db: Firestore,
  contractId: string,
): Promise<StripeBillingSettingsState> {
  const snap = await stripeSettingsRef(db, contractId).get();
  const data = snap.data() ?? {};
  return {
    secretKeyConfigured:
      typeof data.secretKey === 'string' && data.secretKey.length > 0,
    webhookSecretConfigured:
      typeof data.webhookSecret === 'string' && data.webhookSecret.length > 0,
  };
}

/** 設定を保存する（渡された項目だけを上書き）。 */
export async function saveStripeBillingSettings(
  db: Firestore,
  contractId: string,
  patch: { secretKey?: string; webhookSecret?: string },
): Promise<void> {
  await stripeSettingsRef(db, contractId).set(
    { ...patch, updatedAt: new Date().toISOString() },
    { merge: true },
  );
}

// ─── Firestore: 出店者ごとの課金レコード ───

function shopBillingRef(db: Firestore, eventId: string, exhibitorId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(SHOP_BILLINGS_COLLECTION)
    .doc(exhibitorId);
}

function shopBillingsRef(db: Firestore, eventId: string) {
  return db.collection('events').doc(eventId).collection(SHOP_BILLINGS_COLLECTION);
}

function parseShopBillingStatus(value: unknown): ShopBillingStatus {
  return value === 'active' ||
    value === 'paid' ||
    value === 'past_due' ||
    value === 'suspended' ||
    value === 'canceled'
    ? value
    : 'none';
}

function toShopBilling(
  exhibitorId: string,
  data: FirebaseFirestore.DocumentData,
): ShopBilling {
  return {
    exhibitorId,
    billingType: data.billingType === 'one-time' ? 'one-time' : 'subscription',
    stripeCustomerId: stringOrNull(data.stripeCustomerId),
    stripeSubscriptionId: stringOrNull(data.stripeSubscriptionId),
    stripePaymentIntentId: stringOrNull(data.stripePaymentIntentId),
    stripeAccountId: stringOrNull(data.stripeAccountId),
    amount:
      typeof data.amount === 'number'
        ? data.amount
        : typeof data.monthlyAmount === 'number'
          ? data.monthlyAmount
          : 0,
    status: parseShopBillingStatus(data.status),
    currentPeriodEnd: stringOrNull(data.currentPeriodEnd),
    checkoutUrl: stringOrNull(data.checkoutUrl),
    checkoutSessionId: stringOrNull(data.checkoutSessionId),
    canceledByAdmin: data.canceledByAdmin === true,
    updatedAt:
      typeof data.updatedAt === 'string'
        ? data.updatedAt
        : (data.updatedAt?.toDate?.().toISOString() ?? ''),
  };
}

export async function getShopBilling(
  db: Firestore,
  eventId: string,
  exhibitorId: string,
): Promise<ShopBilling | null> {
  const snap = await shopBillingRef(db, eventId, exhibitorId).get();
  if (!snap.exists) return null;
  return toShopBilling(exhibitorId, snap.data()!);
}

export async function listShopBillings(
  db: Firestore,
  eventId: string,
): Promise<ShopBilling[]> {
  const snap = await shopBillingsRef(db, eventId).get();
  return snap.docs.map((doc) => toShopBilling(doc.id, doc.data()));
}

async function writeShopBilling(
  db: Firestore,
  eventId: string,
  exhibitorId: string,
  fields: Record<string, unknown>,
): Promise<ShopBilling> {
  await shopBillingRef(db, eventId, exhibitorId).set(
    { ...fields, updatedAt: new Date().toISOString() },
    { merge: true },
  );
  const billing = await getShopBilling(db, eventId, exhibitorId);
  return billing!;
}

// ─── Firestore: 支払い記録 ───

export async function listBillingPayments(
  db: Firestore,
  eventId: string,
  limit = 50,
): Promise<BillingPaymentRecord[]> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(BILLING_PAYMENTS_COLLECTION)
    .orderBy('occurredAt', 'desc')
    .limit(limit)
    .get();
  return snap.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      exhibitorId: String(data.exhibitorId ?? ''),
      amount: typeof data.amount === 'number' ? data.amount : 0,
      status: data.status === 'failed' ? ('failed' as const) : ('paid' as const),
      paidAt: stringOrNull(data.paidAt),
      occurredAt: typeof data.occurredAt === 'string' ? data.occurredAt : '',
      stripeEventId: String(data.stripeEventId ?? doc.id),
      stripeInvoiceId: stringOrNull(data.stripeInvoiceId),
    };
  });
}

// ─── 純粋関数: 入金一覧 CSV ───

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * ISO文字列を JST の ISO 表記（'YYYY-MM-DDTHH:mm:ss+09:00'）にする。
 * 解釈できなければ空文字。
 */
export function formatJstDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 19) + '+09:00';
}

function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export interface BillingCsvExhibitor {
  id: string;
  name: string;
}

export const BILLING_PAYMENTS_CSV_HEADER = [
  '日時',
  '店名',
  '種別',
  '金額',
  '状態',
  'Stripe請求書ID',
  'チェックアウトセッションID',
  'サブスクリプションID',
] as const;

/** 課金形態の表示ラベル（CSV用）。 */
const BILLING_TYPE_LABELS: Record<ShopBillingType, string> = {
  subscription: '月額',
  'one-time': '一括払い',
};

/**
 * 入金一覧の CSV を組み立てる（純粋関数）。
 * - 種別は出店者ごとの課金レコードの課金形態（月額／一括払い）から引く
 *   （支払い記録自体には持っていないため。課金レコードが無い行は空欄）。
 * - 店名は出店者から、サブスクリプションIDとチェックアウト
 *   セッションIDは課金レコードから引く（セッションIDはその店の直近の
 *   発行セッション）。
 * - 行は発生日時の昇順（経理で読みやすい時系列）。
 * - 先頭に BOM を付け、Excel でそのまま開けるようにする。
 */
export function buildBillingPaymentsCsv(
  payments: BillingPaymentRecord[],
  exhibitors: BillingCsvExhibitor[],
  billings: ShopBilling[],
): string {
  const exhibitorById = new Map(exhibitors.map((e) => [e.id, e]));
  const billingByExhibitor = new Map(billings.map((b) => [b.exhibitorId, b]));
  const sorted = [...payments].sort((a, b) =>
    a.occurredAt.localeCompare(b.occurredAt),
  );
  const lines: string[] = [BILLING_PAYMENTS_CSV_HEADER.join(',')];
  for (const payment of sorted) {
    const exhibitor = exhibitorById.get(payment.exhibitorId);
    const billing = billingByExhibitor.get(payment.exhibitorId);
    const row = [
      formatJstDateTime(payment.paidAt ?? payment.occurredAt),
      exhibitor?.name ?? payment.exhibitorId,
      payment.source === 'manual-ad'
        ? '広告（手動入金）'
        : billing
          ? BILLING_TYPE_LABELS[billing.billingType]
          : '',
      String(payment.amount),
      payment.status === 'paid' ? '支払い済み' : '失敗',
      payment.stripeInvoiceId ?? '',
      billing?.checkoutSessionId ?? '',
      billing?.stripeSubscriptionId ?? '',
    ];
    lines.push(row.map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// ─── 入金の集計（集計CSV・集計レポート用） ───
//
// 明細CSVが「他のソフトへ読み込ませる生データ」なのに対し、こちらは
// 集計ソフトのレポートのように期間で畳んだ集計。日付の区切りは明細CSVと
// 同じく JST（formatJstDateTime の日付部分）でそろえる。

/** 期間ごとの集計（日次・月次・年次で共用）。 */
export interface BillingSummaryBucket {
  /** 'YYYY-MM-DD'（日次）/ 'YYYY-MM'（月次）/ 'YYYY'（年次） */
  period: string;
  paidCount: number;
  paidAmount: number;
  failedCount: number;
}

/** 出店者別月次の集計。 */
export interface BillingShopMonthlyBucket {
  /** 'YYYY-MM' */
  month: string;
  exhibitorId: string;
  shopName: string;
  paidCount: number;
  paidAmount: number;
  failedCount: number;
}

export interface BillingSummary {
  daily: BillingSummaryBucket[];
  monthly: BillingSummaryBucket[];
  yearly: BillingSummaryBucket[];
  shopMonthly: BillingShopMonthlyBucket[];
  totalPaidCount: number;
  totalPaidAmount: number;
  totalFailedCount: number;
}

/**
 * 支払い記録を日次・月次・年次・出店者別月次に集計する（純粋関数）。
 * 日付は明細CSVと同じ基準（paidAt、無ければ occurredAt、JST）。
 * 日付として読めない記録は集計から除く。
 */
export function summarizeBillingPayments(
  payments: BillingPaymentRecord[],
  exhibitors: BillingCsvExhibitor[],
): BillingSummary {
  const exhibitorById = new Map(exhibitors.map((e) => [e.id, e]));
  const daily = new Map<string, BillingSummaryBucket>();
  const monthly = new Map<string, BillingSummaryBucket>();
  const yearly = new Map<string, BillingSummaryBucket>();
  const shopMonthly = new Map<string, BillingShopMonthlyBucket>();
  let totalPaidCount = 0;
  let totalPaidAmount = 0;
  let totalFailedCount = 0;

  const bucketFor = (
    map: Map<string, BillingSummaryBucket>,
    period: string,
  ): BillingSummaryBucket => {
    let bucket = map.get(period);
    if (!bucket) {
      bucket = { period, paidCount: 0, paidAmount: 0, failedCount: 0 };
      map.set(period, bucket);
    }
    return bucket;
  };

  for (const payment of payments) {
    const date = formatJstDateTime(payment.paidAt ?? payment.occurredAt).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const buckets = [
      bucketFor(daily, date),
      bucketFor(monthly, date.slice(0, 7)),
      bucketFor(yearly, date.slice(0, 4)),
    ];
    const shopKey = `${date.slice(0, 7)}|${payment.exhibitorId}`;
    let shopBucket = shopMonthly.get(shopKey);
    if (!shopBucket) {
      shopBucket = {
        month: date.slice(0, 7),
        exhibitorId: payment.exhibitorId,
        shopName: exhibitorById.get(payment.exhibitorId)?.name ?? payment.exhibitorId,
        paidCount: 0,
        paidAmount: 0,
        failedCount: 0,
      };
      shopMonthly.set(shopKey, shopBucket);
    }
    if (payment.status === 'paid') {
      for (const bucket of buckets) {
        bucket.paidCount += 1;
        bucket.paidAmount += payment.amount;
      }
      shopBucket.paidCount += 1;
      shopBucket.paidAmount += payment.amount;
      totalPaidCount += 1;
      totalPaidAmount += payment.amount;
    } else {
      for (const bucket of buckets) bucket.failedCount += 1;
      shopBucket.failedCount += 1;
      totalFailedCount += 1;
    }
  }

  const byPeriod = (a: BillingSummaryBucket, b: BillingSummaryBucket) =>
    a.period.localeCompare(b.period);
  return {
    daily: [...daily.values()].sort(byPeriod),
    monthly: [...monthly.values()].sort(byPeriod),
    yearly: [...yearly.values()].sort(byPeriod),
    shopMonthly: [...shopMonthly.values()].sort(
      (a, b) =>
        a.month.localeCompare(b.month) ||
        b.paidAmount - a.paidAmount ||
        a.shopName.localeCompare(b.shopName),
    ),
    totalPaidCount,
    totalPaidAmount,
    totalFailedCount,
  };
}

/** 集計CSVの組み立て（純粋関数）。明細CSVと同じ BOM + CRLF。 */
export function buildBillingSummaryCsv(summary: BillingSummary): string {
  const lines: string[] = [];
  const section = (
    title: string,
    header: string[],
    rows: string[][],
  ): void => {
    lines.push(title);
    lines.push(header.map(csvEscape).join(','));
    for (const row of rows) lines.push(row.map(csvEscape).join(','));
    lines.push('');
  };
  const bucketRow = (bucket: BillingSummaryBucket): string[] => [
    bucket.period,
    String(bucket.paidCount),
    String(bucket.paidAmount),
    String(bucket.failedCount),
  ];
  const periodHeader = ['期間', '入金件数', '入金額', '失敗件数'];
  section('【日次集計】', periodHeader, summary.daily.map(bucketRow));
  section('【月次集計】', periodHeader, summary.monthly.map(bucketRow));
  section('【年次集計】', periodHeader, summary.yearly.map(bucketRow));
  section(
    '【出店者別月次集計】',
    ['月', '店名', '入金件数', '入金額', '失敗件数'],
    summary.shopMonthly.map((bucket) => [
      bucket.month,
      bucket.shopName,
      String(bucket.paidCount),
      String(bucket.paidAmount),
      String(bucket.failedCount),
    ]),
  );
  section('【総合計】', ['入金件数', '入金額', '失敗件数'], [
    [
      String(summary.totalPaidCount),
      String(summary.totalPaidAmount),
      String(summary.totalFailedCount),
    ],
  ]);
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// ─── オプション有効な契約者の解決 ───

/**
 * ログイン中の主催者（ownerUid）から、出店者課金オプションが有効な
 * 契約者レコードを引く。契約者でない／オプション OFF なら null。
 * API 側は null のとき 404 にして機能の存在自体を隠す。
 */
export async function findEnabledBillingOrganizer(
  ownerUid: string,
): Promise<Organizer | null> {
  const organizer = await findOrganizerByOwnerUid(ownerUid);
  if (!organizer || !organizer.billingOptionEnabled) return null;
  return organizer;
}

// ─── 課金の開始（Checkout セッション発行） ───

export interface StartShopBillingInput {
  contractId: string;
  eventId: string;
  exhibitorId: string;
  exhibitorName: string;
  /** 金額（円）。subscription では月額 */
  amount: number;
  billingType: ShopBillingType;
  /** Checkout 完了後の戻り先。未指定は主催者の課金管理画面。 */
  successUrl?: string;
  cancelUrl?: string;
  /** 決済画面に出る商品名。未指定は出店者料金の既定名。 */
  productName?: string;
}

export type StartShopBillingResult =
  | { ok: true; billing: ShopBilling; checkoutUrl: string }
  | { ok: false; status: number; error: string };

/**
 * 出店者の課金を始める: Stripe 顧客（無ければ作成）＋金額を直接指定して
 * Checkout セッションを発行し、出店者に渡す支払い URL を返す。
 * - subscription: subscription モード。サブスクリプション自体は出店者が
 *   Checkout で支払いを完了した時点で Stripe 側に作られ、Webhook で紐づく。
 * - one-time: payment モード。繰り返し請求はなく、完了時に Webhook で
 *   支払い済みになる。PaymentIntent にも metadata を付け、返金時の
 *   突合（charge.refunded → payment_intent）に使う。
 * 既存の Checkout 未完了セッションがある場合は新しいセッションを
 * 発行し直す（古い URL は失効する）。
 */
/**
 * 決済を受け付けられる状態か（従来のキー保存済み、または Connect
 * 接続済みで決済可能）。広告主応募の支払い要否判定などで使う。
 */
export async function isBillingPaymentConfigured(
  db: Firestore,
  contractId: string,
): Promise<boolean> {
  if ((await getStripeBillingSettings(db, contractId)) !== null) return true;
  if (!isConnectAvailable()) return false;
  const connect = await getConnectState(db, contractId);
  return connect?.readyToProcessPayments === true;
}

/**
 * Connect 経路で課金を始める。接続アカウント上に金額だけの Checkout を
 * 作り、課金レコードに接続アカウントIDを残す（解約時の突合用）。
 * 接続アカウント上の顧客は従来経路の顧客とは別物なので、既存レコードの
 * 顧客IDが Connect 経路のもの（stripeAccountId 一致）のときだけ引き継ぐ。
 */
async function startShopBillingViaConnect(
  db: Firestore,
  input: StartShopBillingInput,
  accountId: string,
): Promise<StartShopBillingResult> {
  const existing = await getShopBilling(db, input.eventId, input.exhibitorId);
  const metadata = {
    contractId: input.contractId,
    eventId: input.eventId,
    exhibitorId: input.exhibitorId,
  };
  const origin = resolveAppOrigin();
  const successUrl =
    input.successUrl ??
    `${origin}/event-admin/${input.eventId}/billing?checkout=success`;
  const cancelUrl =
    input.cancelUrl ??
    `${origin}/event-admin/${input.eventId}/billing?checkout=canceled`;
  try {
    const result = await createConnectCheckout(
      asConnectClient(createConnectClient()),
      {
        accountId,
        customerId:
          existing?.stripeAccountId === accountId
            ? existing.stripeCustomerId
            : null,
        customerName: input.exhibitorName,
        amount: input.amount,
        billingType: input.billingType,
        productName:
          input.productName ??
          (input.billingType === 'subscription'
            ? 'Push-taro 初詣 出店者 月額料金'
            : 'Push-taro 初詣 出店者 料金'),
        metadata,
        successUrl,
        cancelUrl,
      },
    );
    const billing = await writeShopBilling(db, input.eventId, input.exhibitorId, {
      billingType: input.billingType,
      amount: input.amount,
      stripeCustomerId: result.customerId,
      stripeAccountId: accountId,
      checkoutSessionId: result.sessionId,
      checkoutUrl: result.url,
      ...(input.billingType === 'one-time'
        ? { stripePaymentIntentId: null }
        : {}),
      status:
        existing && existing.status !== 'canceled' ? existing.status : 'none',
      canceledByAdmin: false,
    });
    return { ok: true, billing, checkoutUrl: result.url };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error:
        error instanceof Error
          ? error.message
          : '支払いページの発行に失敗しました',
    };
  }
}

export async function startShopBilling(
  db: Firestore,
  input: StartShopBillingInput,
): Promise<StartShopBillingResult> {
  // Connect 接続済みで決済可能な契約は Connect 経路を優先する。
  // 接続途中（決済不可）で従来設定も無い場合は、接続の続きを案内する。
  if (isConnectAvailable()) {
    const connect = await getConnectState(db, input.contractId);
    if (connect?.readyToProcessPayments) {
      return startShopBillingViaConnect(db, input, connect.accountId);
    }
    if (connect) {
      const settings = await getStripeBillingSettings(db, input.contractId);
      if (!settings) {
        return {
          ok: false,
          status: 400,
          error:
            'Stripeの接続が完了していません。課金管理の「Stripeを接続する」から本人確認と入金口座の登録を済ませてください',
        };
      }
    }
  }
  const settings = await getStripeBillingSettings(db, input.contractId);
  if (!settings) {
    return {
      ok: false,
      status: 400,
      error:
        'Stripeの準備ができていません。課金管理の「Stripeを接続する」から接続するか、接続を使わない場合はAPIキーとWebhookシークレットを保存してください',
    };
  }
  const stripe = createStripeClient(settings.secretKey);
  const existing = await getShopBilling(db, input.eventId, input.exhibitorId);

  let customerId = existing?.stripeCustomerId ?? null;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: input.exhibitorName,
      metadata: {
        contractId: input.contractId,
        eventId: input.eventId,
        exhibitorId: input.exhibitorId,
      },
    });
    customerId = customer.id;
  }

  const metadata = {
    contractId: input.contractId,
    eventId: input.eventId,
    exhibitorId: input.exhibitorId,
  };
  const origin = resolveAppOrigin();
  const successUrl =
    input.successUrl ??
    `${origin}/event-admin/${input.eventId}/billing?checkout=success`;
  const cancelUrl =
    input.cancelUrl ??
    `${origin}/event-admin/${input.eventId}/billing?checkout=canceled`;

  const session =
    input.billingType === 'subscription'
      ? await stripe.checkout.sessions.create({
          mode: 'subscription',
          customer: customerId,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'jpy',
                unit_amount: input.amount,
                recurring: { interval: 'month' },
                product_data: {
                  name: input.productName ?? 'Push-taro 初詣 出店者 月額料金',
                },
              },
            },
          ],
          metadata,
          subscription_data: { metadata },
          success_url: successUrl,
          cancel_url: cancelUrl,
        })
      : await stripe.checkout.sessions.create({
          mode: 'payment',
          customer: customerId,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'jpy',
                unit_amount: input.amount,
                product_data: {
                  name: input.productName ?? 'Push-taro 初詣 出店者 料金',
                },
              },
            },
          ],
          metadata,
          payment_intent_data: { metadata },
          success_url: successUrl,
          cancel_url: cancelUrl,
        });
  if (!session.url) {
    return {
      ok: false,
      status: 502,
      error: '支払いページの発行に失敗しました',
    };
  }

  const billing = await writeShopBilling(db, input.eventId, input.exhibitorId, {
    billingType: input.billingType,
    amount: input.amount,
    stripeCustomerId: customerId,
    // 従来経路で発行し直したら Connect の紐づけは外す
    stripeAccountId: null,
    checkoutSessionId: session.id,
    checkoutUrl: session.url,
    // 一括の再発行では、旧い支払いの PaymentIntent を突合対象から外す
    // （返金の突合は新しい支払いが完了した時点で Webhook が付け直す）。
    ...(input.billingType === 'one-time' ? { stripePaymentIntentId: null } : {}),
    status:
      existing && existing.status !== 'canceled' ? existing.status : 'none',
    canceledByAdmin: false,
  });
  return { ok: true, billing, checkoutUrl: session.url };
}

// ─── 解約（月額サブスクのみ） ───

export type CancelShopBillingResult =
  | { ok: true; billing: ShopBilling }
  | { ok: false; status: number; error: string };

/**
 * 出店者の課金を解約する。先に canceledByAdmin を立ててから Stripe 側を
 * 止める（Webhook の customer.subscription.deleted が届いても、
 * 主催者の操作による解約では掲載停止にしないため）。
 * 主催者の解約では掲載は止めない（未払い確定による停止とは扱いが違う）。
 * 一括払いには解約操作はない（返金は Stripe 管理画面側の操作）。
 */
export async function cancelShopBilling(
  db: Firestore,
  contractId: string,
  eventId: string,
  exhibitorId: string,
): Promise<CancelShopBillingResult> {
  const existing = await getShopBilling(db, eventId, exhibitorId);
  if (!existing) {
    return { ok: false, status: 404, error: '課金が見つかりません' };
  }
  if (existing.billingType === 'one-time') {
    return {
      ok: false,
      status: 400,
      error: '一括払いの課金は解約できません。返金はStripeの管理画面で行ってください',
    };
  }
  await writeShopBilling(db, eventId, exhibitorId, { canceledByAdmin: true });

  if (existing.stripeSubscriptionId) {
    try {
      if (existing.stripeAccountId) {
        // Connect 経路のサブスクリプションは接続アカウント上で解約する
        await cancelConnectSubscription(
          asConnectClient(createConnectClient()),
          existing.stripeAccountId,
          existing.stripeSubscriptionId,
        );
      } else {
        const settings = await getStripeBillingSettings(db, contractId);
        if (!settings) {
          return {
            ok: false,
            status: 400,
            error: 'Stripe設定が未完了です。先にAPIキーとWebhookシークレットを保存してください',
          };
        }
        await createStripeClient(settings.secretKey).subscriptions.cancel(
          existing.stripeSubscriptionId,
        );
      }
    } catch (error) {
      // 既に Stripe 側で解約済みの場合は成功扱いにする。
      const code = (error as { code?: string })?.code;
      if (code !== 'resource_missing') {
        return {
          ok: false,
          status: 502,
          error: 'Stripe側の解約に失敗しました。時間をおいて再度お試しください',
        };
      }
    }
  }

  const billing = await writeShopBilling(db, eventId, exhibitorId, {
    status: 'canceled',
    checkoutUrl: null,
    checkoutSessionId: null,
  });
  return { ok: true, billing };
}

// ─── イベント終了時の自動解約 ───

/**
 * 終了処理で自動解約の対象になる課金を選ぶ（純粋関数・テスト対象）。
 * 対象は「そのイベントの・月額サブスクで・サブスクリプションが存在し・
 * まだ解約されていない」ものだけ。一括払いには何もしない。
 */
export function finalizationCancelTargets(
  billings: ShopBilling[],
): ShopBilling[] {
  return billings.filter(
    (billing) =>
      billing.billingType === 'subscription' &&
      billing.stripeSubscriptionId !== null &&
      billing.status !== 'canceled',
  );
}

export interface CancelEventSubscriptionsResult {
  canceledCount: number;
  failedCount: number;
  errors: string[];
}

/**
 * イベント終了処理用: そのイベントの有効なサブスクリプションを、
 * 主催者の Stripe キーで全て解約する。対象はそのイベントの分だけ
 * （他イベントのサブスクリプションには触らない）。
 * ベストエフォート: 個別の失敗は errors に記録して続行する
 * （呼び出し側＝終了処理自体は止めない）。
 */
export async function cancelEventSubscriptionsForFinalization(
  db: Firestore,
  contractId: string,
  eventId: string,
): Promise<CancelEventSubscriptionsResult> {
  const billings = await listShopBillings(db, eventId);
  const targets = finalizationCancelTargets(billings);
  if (targets.length === 0) {
    return { canceledCount: 0, failedCount: 0, errors: [] };
  }
  const settings = await getStripeBillingSettings(db, contractId);
  const connectTargets = targets.filter((target) => target.stripeAccountId);
  if (!settings && connectTargets.length < targets.length) {
    return {
      canceledCount: 0,
      failedCount: targets.length,
      errors: ['Stripe設定が未完了のため、自動解約できませんでした'],
    };
  }
  const stripe = settings ? createStripeClient(settings.secretKey) : null;
  let canceledCount = 0;
  let failedCount = 0;
  const errors: string[] = [];
  for (const target of targets) {
    try {
      if (target.stripeAccountId) {
        await cancelConnectSubscription(
          asConnectClient(createConnectClient()),
          target.stripeAccountId,
          target.stripeSubscriptionId!,
        );
      } else {
        await stripe!.subscriptions.cancel(target.stripeSubscriptionId!);
      }
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code !== 'resource_missing') {
        failedCount += 1;
        errors.push(
          `${target.exhibitorId}: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      // 既に Stripe 側で解約済みなら成功扱い。
    }
    // 終了処理による解約は主催者側の操作として記録する
    // （後着の subscription.deleted で未払い扱いの停止にしない）。
    await writeShopBilling(db, eventId, target.exhibitorId, {
      status: 'canceled',
      canceledByAdmin: true,
      checkoutUrl: null,
      checkoutSessionId: null,
    });
    canceledCount += 1;
  }
  return { canceledCount, failedCount, errors };
}

// ─── Webhook の適用 ───

async function findShopBillingByStripeIds(
  db: Firestore,
  eventIds: string[],
  ids: {
    subscriptionId: string | null;
    customerId: string | null;
    paymentIntentId: string | null;
  },
  options: { skipCustomerMatch: boolean },
): Promise<{ eventId: string; billing: ShopBilling } | null> {
  const fields: Array<{
    field: 'stripeSubscriptionId' | 'stripePaymentIntentId' | 'stripeCustomerId';
    value: string | null;
  }> = [
    { field: 'stripeSubscriptionId', value: ids.subscriptionId },
    { field: 'stripePaymentIntentId', value: ids.paymentIntentId },
    ...(options.skipCustomerMatch
      ? []
      : [{ field: 'stripeCustomerId' as const, value: ids.customerId }]),
  ];
  for (const eventId of eventIds) {
    for (const { field, value } of fields) {
      if (!value) continue;
      const snap = await shopBillingsRef(db, eventId)
        .where(field, '==', value)
        .limit(1)
        .get();
      if (!snap.empty) {
        return { eventId, billing: toShopBilling(snap.docs[0].id, snap.docs[0].data()) };
      }
    }
  }
  return null;
}

function isAlreadyExistsError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  return code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS';
}

export interface ApplyStripeWebhookResult {
  applied: boolean;
  duplicate: boolean;
}

/**
 * 署名検証済みの Webhook イベントをローカル記録へ反映する。
 * - 対象の特定: metadata の所属を優先し、無ければ契約者の全イベント
 *   から Stripe の顧客／サブスクリプション／PaymentIntent ID で引く。
 *   返金（oneTimeOnly）は顧客IDでの突合をしない（別の一括払いを
 *   誤って止めないため、PaymentIntent の突合だけを使う）。
 * - 冪等性: 支払い記録は Stripe イベントIDをドキュメントIDにして
 *   create するため、同じイベントの再送では二重に記録・適用しない。
 *   突き合わせ（lib/stripe-reconcile.ts）が先に記録した支払いへの
 *   後着 Webhook も、請求書ID／PaymentIntent の突合で重複として止める。
 * - 主催者が解約操作をしたサブスクリプションの canceled では、
 *   掲載停止にしない（未払い確定による終了と区別する）。
 */
export async function applyStripeWebhookEffect(
  db: Firestore,
  contractId: string,
  event: StripeWebhookEventLike,
): Promise<ApplyStripeWebhookResult> {
  const effect = effectFromStripeEvent(event);
  if (!effect) return { applied: false, duplicate: false };
  const occurredAt = unixToIso(event.created) ?? new Date().toISOString();

  let target: { eventId: string; billing: ShopBilling } | null = null;
  if (effect.metadataEventId && effect.metadataExhibitorId) {
    const billing = await getShopBilling(
      db,
      effect.metadataEventId,
      effect.metadataExhibitorId,
    );
    if (billing) target = { eventId: effect.metadataEventId, billing };
  }
  if (!target) {
    const organizer = await getOrganizer(contractId);
    if (organizer?.ownerUid) {
      const events = await listEventsByOwner(organizer.ownerUid);
      const found = await findShopBillingByStripeIds(
        db,
        events.map((e) => e.id),
        {
          subscriptionId: effect.subscriptionId,
          customerId: effect.customerId,
          paymentIntentId: effect.paymentIntentId,
        },
        { skipCustomerMatch: effect.oneTimeOnly },
      );
      if (found) target = { eventId: found.eventId, billing: found.billing };
    }
  }
  if (!target) return { applied: false, duplicate: false };
  const { eventId, billing } = target;
  const exhibitorId = billing.exhibitorId;

  // 返金の掲載停止は一括払いの課金にだけ適用する
  // （月額サブスクの支払い返金では止めない）。
  if (effect.oneTimeOnly && billing.billingType !== 'one-time') {
    return { applied: false, duplicate: false };
  }

  if (effect.payment) {
    // 同じ支払いの二重記録を防ぐ突合。支払い記録のドキュメントIDは
    // Stripe イベントIDのため、同じイベントの再送は create の失敗で
    // 止まるが、突き合わせ（lib/stripe-reconcile.ts）が先に記録した
    // 支払いへ後着の Webhook（別のイベントID）が来ると二重になる。
    // - 請求書払い: 同じ請求書・同じ結果（paid/failed）の記録が
    //   既にあれば重複（failed の後の paid は別結果として通す）。
    // - 一括払い: 同じ PaymentIntent で既に paid なら重複。
    const paymentsRef = db
      .collection('events')
      .doc(eventId)
      .collection(BILLING_PAYMENTS_COLLECTION);
    if (effect.payment.invoiceId) {
      const existing = await paymentsRef
        .where('stripeInvoiceId', '==', effect.payment.invoiceId)
        .limit(5)
        .get();
      const alreadyRecorded = existing.docs.some(
        (doc) => doc.data().status === effect.payment!.status,
      );
      if (alreadyRecorded) {
        return { applied: false, duplicate: true };
      }
    } else if (
      effect.paymentIntentId &&
      billing.status === 'paid' &&
      billing.stripePaymentIntentId === effect.paymentIntentId
    ) {
      return { applied: false, duplicate: true };
    }
    const ref = paymentsRef.doc(event.id);
    try {
      await ref.create({
        exhibitorId,
        amount: effect.payment.amount,
        status: effect.payment.status,
        paidAt: effect.payment.paidAt,
        occurredAt,
        stripeEventId: event.id,
        stripeInvoiceId: effect.payment.invoiceId,
      });
    } catch (error) {
      if (isAlreadyExistsError(error)) {
        return { applied: false, duplicate: true };
      }
      throw error;
    }
  }

  let suspend = effect.suspend;
  if (effect.billingPatch.status === 'canceled' && billing.canceledByAdmin) {
    suspend = null;
  }

  await writeShopBilling(db, eventId, exhibitorId, {
    ...effect.billingPatch,
  });
  if (suspend !== null) {
    await setExhibitorBillingSuspended(eventId, exhibitorId, suspend);
  }
  // クーポン投稿方式が「課金」のイベントでは、Stripe 入金で
  // クーポン課金フラグを自動で立て、未払い確定・返金では下げる
  // （グレーアウト表示と認証可否が入金に追随する）。
  const eventConfig = await getEvent(eventId);
  if (eventConfig?.couponSettings?.mode === 'paid') {
    if (effect.payment?.status === 'paid') {
      await setExhibitorCouponPaid(eventId, exhibitorId, true);
    } else if (suspend === true) {
      await setExhibitorCouponPaid(eventId, exhibitorId, false);
    }
  }
  return { applied: true, duplicate: false };
}
