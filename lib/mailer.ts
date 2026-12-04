// lib/mailer.ts
import nodemailer from 'nodemailer';
import sanitizeHtml from 'sanitize-html';
import { wrapMailTemplate, type MailProduct } from './mail-template';

export type { MailProduct } from './mail-template';

const infoMailUser = process.env.INFOMAIL_USER?.trim();
const infoMailPass = process.env.INFOMAIL_PASS?.trim();
const fromAddress = 'info@push-taro.com';
const companyFooter = `
  <hr />
  <p><strong>Push-taro.com</strong></p>
  <p>運営会社：the合同会社</p>
  <p>〒357-0123 埼玉県飯能市中藤下郷23-21</p>
  <p><a href="mailto:${fromAddress}">${fromAddress}</a></p>
`;

const transporter = infoMailUser && infoMailPass
  ? nodemailer.createTransport({
      host: 'smtp.zoho.jp',
      port: 465,
      secure: true,
      auth: {
        user: infoMailUser,
        pass: infoMailPass,
      },
    })
  : null;

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'div', 'span', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'img',
    ],
    allowedAttributes: {
      '*': ['style'],
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
  });
}

function addCompanyFooter(html: string): string {
  return html.includes('中藤下郷') ? html : `${html}${companyFooter}`;
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  attachments,
  template,
  replyTo,
}: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: any[];
  /** 返信先（Reply-To）。お問い合わせ中継など、宛先以外へ返信させたい場合に指定する。 */
  replyTo?: string;
  /**
   * お客さん向けメールの「型」（lib/mail-template）。
   * 指定すると本文に製品ごとの枠・色を被せ、会社フッターの自動付加は行わない
   * （型側に署名フッターがあるため）。運営者向けの内部通知では指定しない。
   */
  template?: MailProduct;
}) {
  if (!transporter || !infoMailUser || !infoMailPass) {
    const errorMessage = 'メール送信は未設定です。INFOMAIL_USER と INFOMAIL_PASS を環境変数に設定してください。';
    console.error('[Mailer]', errorMessage);
    return { success: false, error: errorMessage };
  }

  try {
    const info = await transporter.sendMail({
      from: `Push-taro <${fromAddress}>`,
      to,
      subject,
      ...(replyTo ? { replyTo } : {}),
      html: sanitizeEmailHtml(
        template ? wrapMailTemplate(html, template) : addCompanyFooter(html)
      ),
      ...(text ? { text } : {}),
      attachments,
    });
    console.log('[Mailer] メール送信成功:', info.messageId);
    return { success: true, info };
  } catch (error: any) {
    const message = error?.message || 'メール送信に失敗しました';
    console.error('[Mailer] メール送信エラー:', message, error);
    return { success: false, error: message };
  }
}
