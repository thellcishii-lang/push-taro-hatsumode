// lib/option-apply.ts
// 契約オプション（集金＝課金オプション／広告オプション）の「申込」の土台。
//
// 本家（push-taro）の初詣オプション購入と同じ作法にそろえる:
//   - lib/hatsumode-billing-option.ts / lib/hatsumode-ads-option.ts:
//     申込の時点で購入インテント（status='pending_payment'）をサーバー側に
//     作成し、識別クエリ付きの決済URLを返す。決済リンク未設定なら受付を
//     止める。
//   - lib/purchase-emails.ts: 申込受付メール（決済リンク付き）を申込者
//     本人へ送る（送信部は lib/option-apply-emails.ts）。
//
// 初詣側では申込の入口が主催者コンソール（イベント設定画面）になるため、
// インテントは初詣側の Firestore に契約ID＋イベントIDで記録する。
// オプションの有効化そのものは従来どおり決済確認後のプロビジョニング
// （本家→初詣 organizers の billingOptionEnabled / adsOptionEnabled）で
// 行い、このモジュールでは行わない。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';

export type OptionApplyKind = 'billing' | 'ads';

/** オプション価格（円・税別）。集金・広告ともシーズン買い切り同額。 */
export const HATSUMODE_OPTION_PRICE = 15800;
/** Square が実際に課金する金額（円・税込）。¥15,800（税別）の税込額。 */
export const HATSUMODE_OPTION_AMOUNT_CHARGED = 17380;

/** 申込インテントのコレクション名（本家と同じ名前にそろえる）。 */
export const OPTION_INTENT_COLLECTIONS: Record<OptionApplyKind, string> = {
  billing: 'hatsumode_billing_option_intents',
  ads: 'hatsumode_ads_option_intents',
};

/** 画面・エラーメッセージで使うオプション名。 */
export const OPTION_APPLY_LABELS: Record<OptionApplyKind, string> = {
  billing: '課金オプション',
  ads: '広告オプション',
};

export function isOptionApplyKind(value: unknown): value is OptionApplyKind {
  return value === 'billing' || value === 'ads';
}

/** 決済URLの識別クエリのキー（本家の作法に合わせる）。 */
const PAYMENT_URL_INTENT_PARAMS: Record<OptionApplyKind, string> = {
  billing: 'hatsumodeBillingOption',
  ads: 'adsOption',
};

/**
 * 決済リンクに識別クエリ（契約ID＋インテントID）を付けた決済URL。
 * 本家と同じ形: {決済リンク}?s={契約ID}&{キー}={インテントID}
 */
export function buildOptionPaymentUrl(
  paymentLink: string,
  contractId: string,
  kind: OptionApplyKind,
  intentId: string,
): string {
  const separator = paymentLink.includes('?') ? '&' : '?';
  return (
    `${paymentLink}${separator}s=${encodeURIComponent(contractId)}` +
    `&${PAYMENT_URL_INTENT_PARAMS[kind]}=${encodeURIComponent(intentId)}`
  );
}

export interface OptionApplicationIntentInput {
  kind: OptionApplyKind;
  /** 契約ID（organizers のドキュメントID） */
  contractId: string;
  /** 申込操作をしたイベント */
  eventId: string;
  /** 申込者（契約者）のメールアドレス */
  email: string;
}

/** 申込インテントを作成し、そのIDを返す（本家の createHatsumode*OptionIntent と同型）。 */
export async function createOptionApplicationIntent(
  input: OptionApplicationIntentInput,
): Promise<string> {
  const ref = await db.collection(OPTION_INTENT_COLLECTIONS[input.kind]).add({
    contractId: input.contractId,
    eventId: input.eventId,
    email: input.email,
    amount: HATSUMODE_OPTION_PRICE,
    status: 'pending_payment',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}
