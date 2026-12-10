// lib/option-apply-emails.ts
// 契約オプション（集金＝課金オプション／広告オプション）の申込受付メール。
//
// 本家 lib/purchase-emails.ts の初詣課金オプション／広告オプションの
// 申込メールと同じ文面・作法にそろえる:
//   - 申込受付メールは申込者本人（契約者のメールアドレス）へ送り、
//     あわせて運営宛ての申込通知メールも送る（2026-12-10 Ishii 指示）。
//   - 決済完了（プロビジョニングでオプションが有効化された時点）の
//     メールも、契約者と運営の両方へ送る（同日指示）。
//   - 本文には申し込んだ内容・金額と、そのまま決済に進める Square
//     決済リンク（ボタン）を入れる（あとからメールからでも決済できる）。
//   - 送信はベストエフォート: 失敗しても申込処理は止めない。
//   - 送信は lib/mailer の sendEmail に初詣の型（template: 'hatsumode'）
//     を付けて送る（お客さん向けメールの共通作法）。
import { sendEmail } from './mailer';
import { MAIL_CONTACT_EMAIL } from './mail-template';
import type { OptionApplyKind } from './option-apply';

/**
 * 運営宛て通知の送信先。運用アラート（lib/monitoring の
 * OPERATOR_ALERT_EMAIL）と同じアドレスを使う。
 */
export const OPTION_OPERATOR_EMAIL = MAIL_CONTACT_EMAIL;

/** 運営通知・決済完了メールで使うオプション名（画面表示名）。 */
const OPTION_DISPLAY_LABELS: Record<OptionApplyKind, string> = {
  billing: '集金オプション（出店者課金）',
  ads: '広告オプション',
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const FOOTER = `
<hr />
<p><strong>Push-taro.com</strong></p>
<p>運営会社：the合同会社</p>
<p><a href="mailto:info@push-taro.com">info@push-taro.com</a></p>
`;

/**
 * 決済ボタンの色は製品別ではなく機能別に統一する（2026-11-24 決定）:
 * 決済ボタンは全製品 Push-taro オレンジ（#ff4500）。
 */
const PAYMENT_BUTTON_COLOR = '#ff4500';

function paymentButton(url: string): string {
  return `
<p>
<a href="${url}" style="display:inline-block;padding:12px 24px;background:${PAYMENT_BUTTON_COLOR};color:#fff;border-radius:6px;text-decoration:none;font-weight:bold;">
決済画面へ進む
</a>
</p>`;
}

async function sendBestEffort(
  to: string,
  built: { subject: string; html: string },
  logTag: string,
  // お客さん向けは初詣の型を付け、運営向け内部通知には付けない
  // （lib/mailer の template の作法どおり）。
  useTemplate = true,
): Promise<boolean> {
  if (!to) {
    console.error(`[${logTag}] 送信先メールアドレスが無いため送信をスキップしました`);
    return false;
  }
  try {
    const result = await sendEmail({
      to,
      subject: built.subject,
      html: built.html,
      ...(useTemplate ? { template: 'hatsumode' as const } : {}),
    });
    if (!result.success) {
      console.error(`[${logTag}] メール送信に失敗しました: ${result.error || 'unknown'}`);
    }
    return result.success;
  } catch (error: any) {
    console.error(`[${logTag}] メール送信エラー:`, error?.message || error);
    return false;
  }
}

export interface OptionApplicationEmailInput {
  /** 宛名（契約者の会社名。無ければイベント名） */
  organizerName: string;
  /** 価格（税別・円） */
  priceExcl: number;
  /** Square が実際に課金する金額（税込・円） */
  amountCharged: number;
  /** そのまま決済に進める Square 決済リンク（識別クエリ付き） */
  paymentUrl: string;
}

export function buildBillingOptionApplicationEmail(
  input: OptionApplicationEmailInput,
): { subject: string; html: string } {
  return {
    subject: `課金オプションのお申し込みを受け付けました`,
    html: `
<h2>${input.organizerName} 様</h2>
<p>Push-taro 初詣 の課金オプション（出店者課金）のお申し込みを受け付けました。</p>
<p>料金: ¥${input.priceExcl.toLocaleString()}（税別）<br />
決済額: ¥${input.amountCharged.toLocaleString()}（税込）</p>
<p>以下のリンクより決済手続きをお進めください。</p>
${paymentButton(input.paymentUrl)}
<p>決済が完了すると、課金オプションが自動で有効になります。今シーズン中、追加料金なしでご利用いただけます。</p>
${FOOTER}
`,
  };
}

export async function sendBillingOptionApplicationEmail(
  to: string,
  input: OptionApplicationEmailInput,
): Promise<boolean> {
  return sendBestEffort(
    to,
    buildBillingOptionApplicationEmail(input),
    '初詣課金オプション申込メール',
  );
}

export function buildAdsOptionApplicationEmail(
  input: OptionApplicationEmailInput,
): { subject: string; html: string } {
  return {
    subject: `広告オプションのお申し込みを受け付けました`,
    html: `
<h2>${input.organizerName} 様</h2>
<p>Push-taro 初詣 の広告オプションのお申し込みを受け付けました。</p>
<p>料金: ¥${input.priceExcl.toLocaleString()}（税別）<br />
決済額: ¥${input.amountCharged.toLocaleString()}（税込）</p>
<p>以下のリンクより決済手続きをお進めください。</p>
${paymentButton(input.paymentUrl)}
<p>決済が完了すると、広告オプションが自動で有効になります。今シーズン中（1月31日まで）、追加料金なしでご利用いただけます。</p>
${FOOTER}
`,
  };
}

export async function sendAdsOptionApplicationEmail(
  to: string,
  input: OptionApplicationEmailInput,
): Promise<boolean> {
  return sendBestEffort(
    to,
    buildAdsOptionApplicationEmail(input),
    '初詣広告オプション申込メール',
  );
}

export interface OptionApplicationOperatorEmailInput {
  kind: OptionApplyKind;
  /** 申込操作をしたイベント名 */
  eventName: string;
  eventId: string;
  /** 契約ID（organizers のドキュメントID） */
  contractId: string;
  /** 契約者の会社名（無ければイベント名） */
  organizerName: string;
  /** 契約者のメールアドレス */
  organizerEmail: string;
  /** Square が実際に課金する金額（税込・円） */
  amountCharged: number;
  /** 申込インテントID */
  intentId: string;
}

/** 運営宛ての申込通知メール（申込が入ったことの知らせ）。 */
export function buildOptionApplicationOperatorEmail(
  input: OptionApplicationOperatorEmailInput,
): { subject: string; html: string } {
  const label = OPTION_DISPLAY_LABELS[input.kind];
  return {
    subject: `【初詣】${label}の申し込みがありました`,
    html: `
<p>Push-taro 初詣 の${label}の申し込みがありました。決済はまだ完了していません。</p>
<p>イベント: ${escapeHtml(input.eventName)}（${escapeHtml(input.eventId)}）<br />
契約者: ${escapeHtml(input.organizerName)}（${escapeHtml(input.organizerEmail)}）<br />
契約ID: ${escapeHtml(input.contractId)}<br />
金額: ¥${input.amountCharged.toLocaleString()}（税込）<br />
申込ID: ${escapeHtml(input.intentId)}</p>
`,
  };
}

export async function sendOptionApplicationOperatorEmail(
  input: OptionApplicationOperatorEmailInput,
): Promise<boolean> {
  return sendBestEffort(
    OPTION_OPERATOR_EMAIL,
    buildOptionApplicationOperatorEmail(input),
    '初詣オプション申込・運営通知メール',
    false,
  );
}

export interface OptionPaymentCompletedEmailInput {
  kind: OptionApplyKind;
  /** 宛名（契約者の会社名） */
  organizerName: string;
  /** Square が実際に課金した金額（税込・円） */
  amountCharged: number;
}

/** 契約者宛ての決済完了メール（オプション有効化の知らせ）。 */
export function buildOptionPaymentCompletedEmail(
  input: OptionPaymentCompletedEmailInput,
): { subject: string; html: string } {
  const label = OPTION_DISPLAY_LABELS[input.kind];
  return {
    subject: `${label}の決済が完了しました`,
    html: `
<h2>${escapeHtml(input.organizerName)} 様</h2>
<p>Push-taro 初詣 の${label}の決済が完了し、オプションが有効になりました。</p>
<p>決済額: ¥${input.amountCharged.toLocaleString()}（税込）</p>
<p>今シーズン中、追加料金なしでご利用いただけます。</p>
${FOOTER}
`,
  };
}

export async function sendOptionPaymentCompletedEmail(
  to: string,
  input: OptionPaymentCompletedEmailInput,
): Promise<boolean> {
  return sendBestEffort(
    to,
    buildOptionPaymentCompletedEmail(input),
    '初詣オプション決済完了メール',
  );
}

export interface OptionPaymentCompletedOperatorEmailInput {
  kind: OptionApplyKind;
  /** 契約ID（organizers のドキュメントID） */
  contractId: string;
  /** 契約者の会社名 */
  organizerName: string;
  /** 契約者のメールアドレス */
  organizerEmail: string;
  /** Square が実際に課金した金額（税込・円） */
  amountCharged: number;
}

/** 運営宛ての決済完了通知メール。 */
export function buildOptionPaymentCompletedOperatorEmail(
  input: OptionPaymentCompletedOperatorEmailInput,
): { subject: string; html: string } {
  const label = OPTION_DISPLAY_LABELS[input.kind];
  return {
    subject: `【初詣】${label}の決済が完了しました`,
    html: `
<p>Push-taro 初詣 の${label}の決済が完了し、オプションが有効になりました。</p>
<p>契約者: ${escapeHtml(input.organizerName)}（${escapeHtml(input.organizerEmail)}）<br />
契約ID: ${escapeHtml(input.contractId)}<br />
金額: ¥${input.amountCharged.toLocaleString()}（税込）</p>
`,
  };
}

export async function sendOptionPaymentCompletedOperatorEmail(
  input: OptionPaymentCompletedOperatorEmailInput,
): Promise<boolean> {
  return sendBestEffort(
    OPTION_OPERATOR_EMAIL,
    buildOptionPaymentCompletedOperatorEmail(input),
    '初詣オプション決済完了・運営通知メール',
    false,
  );
}
