// lib/option-links.ts
// 契約オプション（集金オプション／広告オプション）の申込リンクと、
// 契約者レコードから組み立てるオプション状態の純粋ヘルパー。
//
// 申込リンクは Square の決済リンク（公開URL）で、このバックエンドの
// 環境変数で設定する:
//   HATSUMODE_BILLING_OPTION_PAYMENT_LINK … 集金オプション
//   HATSUMODE_ADS_OPTION_PAYMENT_LINK     … 広告オプション
// 未設定（空文字含む）なら null を返し、画面側は「受付準備中」と出す。
// オプションの有効化そのものは、このリポジトリでは行わない
// （決済確認後に運営側／本家のプロビジョニングで organizers の
// billingOptionEnabled / adsOptionEnabled が立つ）。

export const BILLING_OPTION_PAYMENT_LINK_ENV = 'HATSUMODE_BILLING_OPTION_PAYMENT_LINK';
export const ADS_OPTION_PAYMENT_LINK_ENV = 'HATSUMODE_ADS_OPTION_PAYMENT_LINK';

export interface OptionPaymentLinks {
  billingPaymentLink: string | null;
  adsPaymentLink: string | null;
}

function normalizeLink(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** 環境変数からオプション申込リンクを読む（未設定は null）。 */
export function optionPaymentLinks(
  env: Record<string, string | undefined>,
): OptionPaymentLinks {
  return {
    billingPaymentLink: normalizeLink(env[BILLING_OPTION_PAYMENT_LINK_ENV]),
    adsPaymentLink: normalizeLink(env[ADS_OPTION_PAYMENT_LINK_ENV]),
  };
}

/** 主催者コンソールに返すオプション状態（契約の有無＋申込リンク）。 */
export interface OrganizerOptionStatus {
  billingOptionEnabled: boolean;
  adsOptionEnabled: boolean;
  billingPaymentLink: string | null;
  adsPaymentLink: string | null;
}

/**
 * 契約者レコード（無ければ null）と環境変数からオプション状態を組み立てる。
 * 契約者レコードが無い場合は両オプションとも未契約扱い。
 */
export function buildOrganizerOptionStatus(
  organizer: { billingOptionEnabled?: boolean; adsOptionEnabled?: boolean } | null,
  env: Record<string, string | undefined>,
): OrganizerOptionStatus {
  const links = optionPaymentLinks(env);
  return {
    billingOptionEnabled: organizer?.billingOptionEnabled === true,
    adsOptionEnabled: organizer?.adsOptionEnabled === true,
    billingPaymentLink: links.billingPaymentLink,
    adsPaymentLink: links.adsPaymentLink,
  };
}
