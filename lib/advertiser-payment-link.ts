// lib/advertiser-payment-link.ts
// 既存の広告主（広告を持つ出店者を含む）へ、広告料金の Stripe 支払い
// リンクを発行する（2026-12-12 Ishii「支払いリンク発行をつけて」）。
//
// - 金額は広告設定の料金（event.adsPrice）。決済は応募時と同じ
//   店舗課金 Checkout 発行（lib/event-billing.ts の startShopBilling）を
//   一括払いで流用する: Connect 接続済みなら接続アカウント上の
//   金額だけの Checkout、未接続なら主催者自身の Stripe キー経路。
// - 発行したセッションIDを入金記録（adPlacements）に残し、Webhook の
//   checkout.session.completed がそのセッションと一致したときだけ
//   入金確認（paymentSource 'stripe'）にする。店舗課金の支払い記録側
//   でも同じ支払いが数えられるため、集計の二重計上は起きない
//   （lib/event-billing.ts の manualAdPaymentRecords 参照）。
// - 再発行は新しいセッションで上書きする。古いセッションで支払われても
//   突合しない（店舗課金側の記録は残るが、広告の入金確認にはならない）。
import { db } from './firebase-admin';
import type { EventConfig } from './event';
import { getEvent } from './event-store';
import { getExhibitor } from './event-coupon';
import { advertiserLoginUrl } from './exhibitor-access';
import {
  isBillingPaymentConfigured,
  startShopBilling,
  type StripeWebhookEventLike,
} from './event-billing';
import {
  getAdPlacement,
  recordAdPaymentLink,
  setAdPayment,
  type AdPlacement,
} from './event-ads';
import { findOrganizerByOwnerUid } from './organizers';

/** 支払いリンクを発行できない理由（管理画面の案内表示用）。 */
export type AdvertiserPaymentLinkUnavailableReason =
  | 'price-unset'
  | 'free'
  | 'billing-option-off'
  | 'stripe-not-configured';

export interface AdvertiserPaymentLinkAvailability {
  available: boolean;
  reason: AdvertiserPaymentLinkUnavailableReason | null;
}

/**
 * 支払いリンクを発行できる状態か（純粋関数）。
 * 料金未設定・0円・課金オプション未契約・Stripe 未設定の順に判定する。
 */
export function advertiserPaymentLinkAvailability(input: {
  adsPrice: number | null;
  billingOptionEnabled: boolean;
  stripeConfigured: boolean;
}): AdvertiserPaymentLinkAvailability {
  if (input.adsPrice === null) return { available: false, reason: 'price-unset' };
  if (input.adsPrice === 0) return { available: false, reason: 'free' };
  if (!input.billingOptionEnabled) {
    return { available: false, reason: 'billing-option-off' };
  }
  if (!input.stripeConfigured) {
    return { available: false, reason: 'stripe-not-configured' };
  }
  return { available: true, reason: null };
}

const UNAVAILABLE_MESSAGES: Record<
  AdvertiserPaymentLinkUnavailableReason,
  string
> = {
  'price-unset':
    '広告料金が未設定です。広告設定で料金を入れてから発行してください',
  free: '広告料金が0円のため、支払いリンクは不要です',
  'billing-option-off':
    '課金オプションが未契約のため発行できません。課金管理から課金オプションを申し込んでください',
  'stripe-not-configured':
    'Stripeが未設定のため発行できません。課金管理でStripeを接続するか、Stripeキーを保存してください',
};

export interface AdvertiserPaymentLinkDeps {
  loadEvent: (eventId: string) => Promise<EventConfig | null>;
  findOrganizer: (
    ownerUid: string,
  ) => Promise<{ contractId: string; billingOptionEnabled: boolean } | null>;
  stripeConfigured: (contractId: string) => Promise<boolean>;
  exhibitorName: (
    eventId: string,
    exhibitorId: string,
  ) => Promise<string | null>;
  getPlacement: (
    eventId: string,
    exhibitorId: string,
  ) => Promise<AdPlacement | null>;
  startPayment: (input: {
    contractId: string;
    eventId: string;
    exhibitorId: string;
    exhibitorName: string;
    amount: number;
  }) => Promise<
    | { ok: true; checkoutUrl: string; checkoutSessionId: string }
    | { ok: false; status: number; error: string }
  >;
  recordLink: (
    eventId: string,
    exhibitorId: string,
    link: { checkoutUrl: string; checkoutSessionId: string },
  ) => Promise<AdPlacement>;
  markAdPaid: (eventId: string, exhibitorId: string) => Promise<void>;
}

const defaultDeps: AdvertiserPaymentLinkDeps = {
  loadEvent: (eventId) => getEvent(eventId),
  findOrganizer: (ownerUid) => findOrganizerByOwnerUid(ownerUid),
  stripeConfigured: (contractId) => isBillingPaymentConfigured(db, contractId),
  exhibitorName: async (eventId, exhibitorId) => {
    const exhibitor = await getExhibitor(eventId, exhibitorId);
    return exhibitor ? exhibitor.name : null;
  },
  getPlacement: (eventId, exhibitorId) => getAdPlacement(eventId, exhibitorId),
  startPayment: async (input) => {
    const result = await startShopBilling(db, {
      contractId: input.contractId,
      eventId: input.eventId,
      exhibitorId: input.exhibitorId,
      exhibitorName: input.exhibitorName,
      amount: input.amount,
      billingType: 'one-time',
      productName: 'Push-taro 初詣 広告掲載料',
      successUrl: advertiserLoginUrl(input.eventId),
      cancelUrl: advertiserLoginUrl(input.eventId),
    });
    if (!result.ok) return result;
    return {
      ok: true,
      checkoutUrl: result.checkoutUrl,
      checkoutSessionId: result.billing.checkoutSessionId ?? '',
    };
  },
  recordLink: (eventId, exhibitorId, link) =>
    recordAdPaymentLink(eventId, exhibitorId, link),
  markAdPaid: async (eventId, exhibitorId) => {
    await setAdPayment(eventId, exhibitorId, 'paid', '広告料金のStripe支払い', {
      source: 'stripe',
    });
  },
};

export type IssueAdvertiserPaymentLinkResult =
  | { ok: true; checkoutUrl: string; placement: AdPlacement }
  | { ok: false; status: number; error: string };

/**
 * 広告料金の支払いリンクを発行する。
 * - 入金確認済み（active）には発行しない（409）。
 * - 料金・課金オプション・Stripe 設定がそろっていない間は理由付きで
 *   400 を返す（管理画面は同じ判定でボタンを無効化する）。
 */
export async function issueAdvertiserPaymentLink(
  eventId: string,
  exhibitorId: string,
  deps: AdvertiserPaymentLinkDeps = defaultDeps,
): Promise<IssueAdvertiserPaymentLinkResult> {
  const event = await deps.loadEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const exhibitorName = await deps.exhibitorName(eventId, exhibitorId);
  if (exhibitorName === null) {
    return { ok: false, status: 404, error: '広告主が見つかりません' };
  }
  const placement = await deps.getPlacement(eventId, exhibitorId);
  if (placement?.status === 'active') {
    return { ok: false, status: 409, error: '入金確認済みです' };
  }

  const organizer = await deps.findOrganizer(event.ownerUid);
  const stripeConfigured =
    organizer?.billingOptionEnabled === true
      ? await deps.stripeConfigured(organizer.contractId)
      : false;
  const availability = advertiserPaymentLinkAvailability({
    adsPrice: event.adsPrice,
    billingOptionEnabled: organizer?.billingOptionEnabled === true,
    stripeConfigured,
  });
  if (!availability.available || !organizer || event.adsPrice === null) {
    return {
      ok: false,
      status: 400,
      error: availability.reason
        ? UNAVAILABLE_MESSAGES[availability.reason]
        : '支払いリンクを発行できません',
    };
  }

  const started = await deps.startPayment({
    contractId: organizer.contractId,
    eventId,
    exhibitorId,
    exhibitorName,
    amount: event.adsPrice,
  });
  if (!started.ok) return started;
  if (!started.checkoutSessionId) {
    return { ok: false, status: 502, error: '支払いページの発行に失敗しました' };
  }
  const recorded = await deps.recordLink(eventId, exhibitorId, {
    checkoutUrl: started.checkoutUrl,
    checkoutSessionId: started.checkoutSessionId,
  });
  return { ok: true, checkoutUrl: started.checkoutUrl, placement: recorded };
}

/**
 * Stripe Webhook の支払い完了を、発行済み支払いリンクへ反映する。
 * 発行したセッションIDと一致した checkout.session.completed のときだけ
 * 入金確認にする（店舗課金の通常の支払いでは広告を入金済みにしない）。
 * 対象でなければ false。再送では入金確認済みのため二重に適用しない。
 */
export async function handleAdvertiserPaymentLinkStripePayment(
  event: StripeWebhookEventLike,
  deps: AdvertiserPaymentLinkDeps = defaultDeps,
): Promise<boolean> {
  if (event.type !== 'checkout.session.completed') return false;
  const object = (event.data?.object ?? {}) as Record<string, unknown>;
  if (
    object.payment_status !== 'paid' &&
    object.payment_status !== 'no_payment_required'
  ) {
    return false;
  }
  const metadata =
    typeof object.metadata === 'object' && object.metadata !== null
      ? (object.metadata as Record<string, unknown>)
      : null;
  const eventId =
    typeof metadata?.eventId === 'string' ? metadata.eventId : null;
  const exhibitorId =
    typeof metadata?.exhibitorId === 'string' ? metadata.exhibitorId : null;
  const sessionId = typeof object.id === 'string' ? object.id : null;
  if (!eventId || !exhibitorId || !sessionId) return false;

  const placement = await deps.getPlacement(eventId, exhibitorId);
  if (!placement || placement.status === 'active') return false;
  if (placement.checkoutSessionId !== sessionId) return false;

  await deps.markAdPaid(eventId, exhibitorId);
  return true;
}
