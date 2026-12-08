// lib/option-apply-emails.ts
// 契約オプション（集金＝課金オプション／広告オプション）の申込受付メール。
//
// 本家 lib/purchase-emails.ts の初詣課金オプション／広告オプションの
// 申込メールと同じ文面・作法にそろえる:
//   - 宛先は申込者本人（契約者のメールアドレス）のみ。運営宛ての控えは
//     本家の作法でも送らない。
//   - 本文には申し込んだ内容・金額と、そのまま決済に進める Square
//     決済リンク（ボタン）を入れる（あとからメールからでも決済できる）。
//   - 送信はベストエフォート: 失敗しても申込処理は止めない。
//   - 送信は lib/mailer の sendEmail に初詣の型（template: 'hatsumode'）
//     を付けて送る（お客さん向けメールの共通作法）。
import { sendEmail } from './mailer';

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
      template: 'hatsumode',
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
