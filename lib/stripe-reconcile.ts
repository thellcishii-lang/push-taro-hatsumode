// lib/stripe-reconcile.ts
// Stripe 支払いの突き合わせ（sync-on-read）。
//
// 背景: Stripe Connect の Webhook 宛先が正しく設定されていても、
// 配信されないことがある（実地で発生: 接続アカウント上の実決済が
// 完了しているのに Webhook が1件も届かず、課金が未払いのまま残った）。
// Webhook だけに頼ると、主催者は「払われているのに未払い表示」から
// 抜け出せない。
//
// 形: 課金管理・広告管理（と AI編集の同じ読み取り）が一覧を返す前に、
// 未払いのまま発行済みセッション／サブスクリプションを持つ記録だけを
// Stripe へ問い合わせ、支払いが完了していれば Webhook とまったく同じ
// 適用経路（applyStripeWebhookEffect と広告側の後続処理）で反映する。
// - 反映は Webhook イベントと同等の形を組み立てて既存経路へ渡すため、
//   支払い記録・掲載停止の復旧・クーポン課金フラグ・広告の入金確認
//   （掲載とクーポン有効化）・応募アカウント有効化と完了メールまで、
//   Webhook が届いた場合と一致する。
// - 冪等: 支払い済みの記録は対象にしない。突き合わせで先に記録した
//   支払いへ後着の Webhook が来ても、applyStripeWebhookEffect の
//   請求書ID／PaymentIntent 突合で二重記録にならない。
// - 安全側: 1回の読み取りで問い合わせるのは上限件数まで。Stripe への
//   問い合わせが失敗した記録はログに残して飛ばし、読み取り自体は
//   失敗させない（Stripe に届かない間は従来どおり Webhook 待ち）。
// - 月額サブスクリプションも対象: セッション完了でサブスクリプション
//   を紐づけ、サブスクリプション状態と直近請求書の支払いを Webhook
//   相当の効果で反映する。
import type { Firestore } from 'firebase-admin/firestore';
import {
  applyStripeWebhookEffect,
  createStripeClient,
  effectFromStripeEvent,
  getStripeBillingSettings,
  type ShopBilling,
  type StripeWebhookEffect,
  type StripeWebhookEventLike,
} from './event-billing';
import {
  createConnectClient,
  getConnectState,
  isConnectAvailable,
} from './stripe-connect';
import { handleAdvertiserPaymentLinkStripePayment } from './advertiser-payment-link';
import { handleAdsApplicationStripePayment } from './ads-applications';
import type { AdPlacement } from './event-ads';

/** 1回の読み取りで Stripe へ問い合わせる上限（課金・広告それぞれ）。 */
export const RECONCILE_LIMIT = 20;

// ─── 純粋関数: 突き合わせ対象の選定 ───

/**
 * 店舗課金が突き合わせ対象か（純粋関数）。
 * - 支払い済み（paid / active）と解約済みは対象外（解約を蘇らせない）。
 * - 一括払いは発行済みセッションがあるもの。
 * - 月額は発行済みセッション、または紐づけ済みサブスクリプションが
 *   あるもの（セッションが消費済みでもサブスクリプション側で追える）。
 */
export function shopBillingNeedsReconcile(billing: ShopBilling): boolean {
  if (
    billing.status === 'paid' ||
    billing.status === 'active' ||
    billing.status === 'canceled'
  ) {
    return false;
  }
  if (billing.billingType === 'one-time') {
    return billing.checkoutSessionId !== null;
  }
  return (
    billing.checkoutSessionId !== null ||
    billing.stripeSubscriptionId !== null
  );
}

/**
 * 広告の入金記録が突き合わせ対象か（純粋関数）。
 * 入金確認済み（active）と掲載終了（canceled）は対象外で、
 * 発行済みの支払いリンク（セッション）があるものだけ。
 */
export function adPlacementNeedsReconcile(placement: AdPlacement): boolean {
  if (placement.status === 'active' || placement.status === 'canceled') {
    return false;
  }
  return placement.checkoutSessionId !== null;
}

// ─── 依存（テストで差し替え可能） ───

/**
 * 突き合わせに使う Stripe 取得と適用処理。
 * 取得系は、決済経路（Connect／主催者自身のキー）が用意できない
 * 記録では null を返す（その記録は静かに飛ばす）。
 */
export interface StripeReconcileDeps {
  retrieveCheckoutSession(
    billing: ShopBilling | null,
    sessionId: string,
  ): Promise<Record<string, unknown> | null>;
  retrieveSubscription(
    billing: ShopBilling,
    subscriptionId: string,
  ): Promise<Record<string, unknown> | null>;
  retrieveInvoice(
    billing: ShopBilling,
    invoiceId: string,
  ): Promise<Record<string, unknown> | null>;
  applyEvent(
    event: StripeWebhookEventLike,
  ): Promise<{ applied: boolean; duplicate: boolean }>;
  handleAdvertiserPaymentLink(event: StripeWebhookEventLike): Promise<boolean>;
  handleAdsApplication(event: StripeWebhookEventLike): Promise<boolean>;
  logError(message: string, error: unknown): void;
}

/** テストで差し替えられるよう、Stripe クライアントの使う部分だけを型で表す。 */
export interface ReconcileStripeClient {
  checkout: {
    sessions: {
      retrieve(
        id: string,
        params?: Record<string, unknown>,
        options?: { stripeAccount?: string },
      ): Promise<Record<string, unknown>>;
    };
  };
  subscriptions: {
    retrieve(
      id: string,
      params?: Record<string, unknown>,
      options?: { stripeAccount?: string },
    ): Promise<Record<string, unknown>>;
  };
  invoices: {
    retrieve(
      id: string,
      params?: Record<string, unknown>,
      options?: { stripeAccount?: string },
    ): Promise<Record<string, unknown>>;
  };
}

function createDefaultDeps(
  db: Firestore,
  contractId: string,
): StripeReconcileDeps {
  let ownClient: ReconcileStripeClient | null | undefined;
  const connectClients = new Map<string, ReconcileStripeClient>();

  async function clientFor(
    billing: ShopBilling | null,
  ): Promise<{
    client: ReconcileStripeClient;
    stripeAccount?: string;
  } | null> {
    // Connect 経路で発行した課金は、発行時の接続アカウントで引く。
    if (billing?.stripeAccountId) {
      if (!isConnectAvailable()) return null;
      let client = connectClients.get(billing.stripeAccountId);
      if (!client) {
        client = createConnectClient() as unknown as ReconcileStripeClient;
        connectClients.set(billing.stripeAccountId, client);
      }
      return { client, stripeAccount: billing.stripeAccountId };
    }
    // 従来経路: 主催者自身の保存キーで引く。
    if (ownClient === undefined) {
      const settings = await getStripeBillingSettings(db, contractId);
      ownClient = settings
        ? (createStripeClient(
            settings.secretKey,
          ) as unknown as ReconcileStripeClient)
        : null;
    }
    if (ownClient) return { client: ownClient };
    // 課金レコードが無い広告の入金記録向けの予備: 接続済みなら
    // その接続アカウントで引く。
    if (!billing && isConnectAvailable()) {
      const state = await getConnectState(db, contractId);
      if (state?.readyToProcessPayments) {
        return {
          client: createConnectClient() as unknown as ReconcileStripeClient,
          stripeAccount: state.accountId,
        };
      }
    }
    return null;
  }

  async function retrieve(
    billing: ShopBilling | null,
    kind: 'session' | 'subscription' | 'invoice',
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const resolved = await clientFor(billing);
    if (!resolved) return null;
    const options = resolved.stripeAccount
      ? { stripeAccount: resolved.stripeAccount }
      : undefined;
    if (kind === 'session') {
      return resolved.client.checkout.sessions.retrieve(id, {}, options);
    }
    if (kind === 'subscription') {
      return resolved.client.subscriptions.retrieve(id, {}, options);
    }
    return resolved.client.invoices.retrieve(id, {}, options);
  }

  return {
    retrieveCheckoutSession: (billing, sessionId) =>
      retrieve(billing, 'session', sessionId),
    retrieveSubscription: (billing, subscriptionId) =>
      retrieve(billing, 'subscription', subscriptionId),
    retrieveInvoice: (billing, invoiceId) =>
      retrieve(billing, 'invoice', invoiceId),
    applyEvent: (event) => applyStripeWebhookEffect(db, contractId, event),
    handleAdvertiserPaymentLink: (event) =>
      handleAdvertiserPaymentLinkStripePayment(event),
    handleAdsApplication: (event) => handleAdsApplicationStripePayment(event),
    logError: (message, error) => {
      console.error(`[stripe-reconcile] ${message}`, error);
    },
  };
}

// ─── 突き合わせ本体 ───

export interface ReconcileResult {
  /** Stripe へ問い合わせた（対象になった）件数 */
  checked: number;
  /** 支払い済み等へ状態が進んだ件数（呼び出し側の再読み込み判定用） */
  flipped: number;
}

function syntheticEvent(
  id: string,
  type: string,
  object: Record<string, unknown>,
): StripeWebhookEventLike {
  return {
    id,
    type,
    created: typeof object.created === 'number' ? object.created : undefined,
    data: { object },
  };
}

function isSessionPaid(session: Record<string, unknown>): boolean {
  return (
    session.payment_status === 'paid' ||
    session.payment_status === 'no_payment_required'
  );
}

/** Webhook 経路と同じ広告側の後続処理（ベストエフォート）。 */
async function runAdvertiserHandlers(
  event: StripeWebhookEventLike,
  deps: StripeReconcileDeps,
): Promise<void> {
  try {
    await deps.handleAdvertiserPaymentLink(event);
  } catch (error) {
    deps.logError('advertiser payment link handling failed', error);
  }
  try {
    await deps.handleAdsApplication(event);
  } catch (error) {
    deps.logError('ads application handling failed', error);
  }
}

/**
 * サブスクリプション状態の効果が、現在の課金レコードと食い違うか。
 * 同じ状態・同じ期間終了なら書き直さない（読み取りのたびに
 * 更新日時だけが進むのを避ける）。
 */
function subscriptionEffectDiffers(
  effect: StripeWebhookEffect,
  billing: ShopBilling,
): boolean {
  if (effect.billingPatch.status !== billing.status) return true;
  const nextPeriodEnd = effect.billingPatch.currentPeriodEnd ?? null;
  return nextPeriodEnd !== billing.currentPeriodEnd;
}

/** サブスクリプションの直近請求書が支払い済みなら、その請求書を返す。 */
async function latestPaidInvoice(
  billing: ShopBilling,
  subscription: Record<string, unknown>,
  deps: StripeReconcileDeps,
): Promise<Record<string, unknown> | null> {
  const latest = subscription.latest_invoice;
  if (typeof latest === 'string' && latest) {
    const invoice = await deps.retrieveInvoice(billing, latest);
    return invoice?.status === 'paid' ? invoice : null;
  }
  if (typeof latest === 'object' && latest !== null) {
    const record = latest as Record<string, unknown>;
    if (record.status === 'paid' && typeof record.amount_paid === 'number') {
      return record;
    }
    if (typeof record.id === 'string' && record.id) {
      const invoice = await deps.retrieveInvoice(billing, record.id);
      return invoice?.status === 'paid' ? invoice : null;
    }
  }
  return null;
}

/** 店舗課金1件の突き合わせ。状態が進んだら true。 */
async function reconcileOneShopBilling(
  billing: ShopBilling,
  deps: StripeReconcileDeps,
): Promise<boolean> {
  let changed = false;
  let subscriptionId = billing.stripeSubscriptionId;

  if (billing.checkoutSessionId) {
    const session = await deps.retrieveCheckoutSession(
      billing,
      billing.checkoutSessionId,
    );
    if (session) {
      const sessionId =
        typeof session.id === 'string' && session.id
          ? session.id
          : billing.checkoutSessionId;
      if (session.mode === 'payment' && isSessionPaid(session)) {
        const event = syntheticEvent(
          `reconcile:cs:${sessionId}`,
          'checkout.session.completed',
          session,
        );
        const result = await deps.applyEvent(event);
        if (result.applied) {
          changed = true;
          await runAdvertiserHandlers(event, deps);
        }
      } else if (
        session.mode === 'subscription' &&
        session.status === 'complete'
      ) {
        // サブスクリプションの紐づけ（支払い自体は請求書側で反映する）。
        const event = syntheticEvent(
          `reconcile:cs:${sessionId}`,
          'checkout.session.completed',
          session,
        );
        const result = await deps.applyEvent(event);
        if (result.applied) changed = true;
        if (typeof session.subscription === 'string' && session.subscription) {
          subscriptionId = session.subscription;
        }
      }
    }
  }

  if (billing.billingType === 'subscription' && subscriptionId) {
    const subscription = await deps.retrieveSubscription(
      billing,
      subscriptionId,
    );
    if (subscription) {
      const subscriptionEvent = syntheticEvent(
        `reconcile:sub:${subscriptionId}`,
        'customer.subscription.updated',
        subscription,
      );
      const effect = effectFromStripeEvent(subscriptionEvent);
      if (effect && subscriptionEffectDiffers(effect, billing)) {
        const result = await deps.applyEvent(subscriptionEvent);
        if (result.applied) changed = true;
      }
      if (
        subscription.status === 'active' ||
        subscription.status === 'trialing'
      ) {
        const invoice = await latestPaidInvoice(billing, subscription, deps);
        if (invoice && typeof invoice.id === 'string' && invoice.id) {
          const invoiceEvent = syntheticEvent(
            `reconcile:invoice:${invoice.id}`,
            'invoice.paid',
            invoice,
          );
          const result = await deps.applyEvent(invoiceEvent);
          if (result.applied) {
            changed = true;
            await runAdvertiserHandlers(invoiceEvent, deps);
          }
        }
      }
    }
  }

  return changed;
}

/**
 * 店舗課金一覧の突き合わせ。対象だけを上限件数まで Stripe へ
 * 問い合わせ、支払い済みなら Webhook と同じ経路で反映する。
 * 個別の失敗はログに残して続行し、例外は投げない。
 */
export async function reconcileShopBillings(
  db: Firestore,
  contractId: string,
  billings: ShopBilling[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  const candidates = billings
    .filter(shopBillingNeedsReconcile)
    .slice(0, RECONCILE_LIMIT);
  let flipped = 0;
  for (const billing of candidates) {
    try {
      if (await reconcileOneShopBilling(billing, deps)) flipped += 1;
    } catch (error) {
      deps.logError(
        `shop billing reconcile failed for ${billing.exhibitorId}`,
        error,
      );
    }
  }
  return { checked: candidates.length, flipped };
}

/**
 * 広告の入金記録の突き合わせ。発行済みセッションが支払い済みなら、
 * Webhook と同じ順序（店舗課金の反映 → 広告の入金確認 → 応募の
 * 有効化）で反映する。入金確認は setAdPayment 経由のため、承認済み
 * 広告の掲載とクーポン有効化も Webhook 時と同じく付いてくる。
 * 個別の失敗はログに残して続行し、例外は投げない。
 */
export async function reconcileAdPlacements(
  db: Firestore,
  contractId: string,
  placements: AdPlacement[],
  billings: ShopBilling[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  const billingByExhibitor = new Map(
    billings.map((billing) => [billing.exhibitorId, billing]),
  );
  const candidates = placements
    .filter(adPlacementNeedsReconcile)
    .slice(0, RECONCILE_LIMIT);
  let flipped = 0;
  for (const placement of candidates) {
    try {
      const billing = billingByExhibitor.get(placement.exhibitorId) ?? null;
      const session = await deps.retrieveCheckoutSession(
        billing,
        placement.checkoutSessionId!,
      );
      if (!session || !isSessionPaid(session)) continue;
      const event = syntheticEvent(
        `reconcile:cs:${placement.checkoutSessionId}`,
        'checkout.session.completed',
        session,
      );
      // 店舗課金側の支払い記録を先にそろえる（Webhook と同じ順序）。
      // ここが失敗しても広告の入金確認は試みる。
      try {
        await deps.applyEvent(event);
      } catch (error) {
        deps.logError(
          `billing apply failed for ad placement ${placement.exhibitorId}`,
          error,
        );
      }
      const marked = await deps.handleAdvertiserPaymentLink(event);
      if (marked) flipped += 1;
      try {
        await deps.handleAdsApplication(event);
      } catch (error) {
        deps.logError('ads application handling failed', error);
      }
    } catch (error) {
      deps.logError(
        `ad placement reconcile failed for ${placement.exhibitorId}`,
        error,
      );
    }
  }
  return { checked: candidates.length, flipped };
}

/**
 * 課金と広告の突き合わせをまとめて行う（読み取り経路用）。
 * 課金側の反映で広告の入金確認まで進むことがあるため課金を先に行い、
 * 残った広告の入金記録を続けて突き合わせる。例外は投げない。
 */
export async function reconcileEventPayments(
  db: Firestore,
  contractId: string,
  billings: ShopBilling[],
  placements: AdPlacement[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  try {
    const billingResult = await reconcileShopBillings(
      db,
      contractId,
      billings,
      deps,
    );
    const placementResult = await reconcileAdPlacements(
      db,
      contractId,
      placements,
      billings,
      deps,
    );
    return {
      checked: billingResult.checked + placementResult.checked,
      flipped: billingResult.flipped + placementResult.flipped,
    };
  } catch (error) {
    deps.logError('reconcile failed', error);
    return { checked: 0, flipped: 0 };
  }
}
