// お問い合わせ中継（特設サイト → 主催者メール）の受付処理。
//
// 特設サイトは本家（push-taro.com）側にあり、フォーム送信は本家が
// HMAC 署名付きでこのアプリへ中継してくる（認証は lib/provisioning-auth）。
// ここでは宛先を解決して既存メーラーで主催者へ送る。送信元は
// info@push-taro.com、Reply-To は訪問者のメールアドレスにするため、
// 主催者がそのまま返信すれば訪問者に直接届く（中継は往路のみ）。
//
// 宛先の優先順位:
// 1. 特商法表記（siteSettings.legal.tokusho）のメールアドレス
// （サイトに公開している問い合わせ先なので、届け先として自然）
// 2. 主催者アカウントのメールアドレス（Firebase Auth）
//
// レート制限はイベント単位（30件/時間）。呼び出し元は本家に一本化
// されるため IP 単位（lib/rate-limit.ts）では数えられない。
import { authAdmin, db} from './firebase-admin';
import { sendEmail} from './mailer';
import type { EventConfig} from './event';
import { getEvent} from './event-store';

export const CONTACT_RELAY_LIMITS_COLLECTION = 'contactRelayLimits';
/** イベント単位のレート制限: 1時間あたりの上限件数。 */
export const CONTACT_RELAY_LIMIT_PER_HOUR = 30;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export const CONTACT_VISITOR_NAME_MAX = 50;
export const CONTACT_SUBJECT_MAX = 100;
export const CONTACT_BODY_MAX = 5000;
export const CONTACT_SITE_NAME_MAX = 100;

export interface ContactRelayInput {
eventId: string;
/** 訪問者の表示名（任意） */
visitorName: string | null;
/** 訪問者のメールアドレス（返信先） */
replyTo: string;
subject: string;
body: string;
/** フォームが置かれた特設サイトの名前（任意。件名の表示に使う） */
siteName: string | null;
}

export type ContactRelayValidation =
| { ok: true; input: ContactRelayInput}
| { ok: false; error: string};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function optionalText(value: unknown, max: number): string | null {
if (typeof value!== 'string') return null;
const trimmed = value.trim();
if (!trimmed) return null;
return trimmed.slice(0, max);
}

/** リクエストボディの検証と正規化（純粋関数）。 */
export function validateContactRelayInput(body: unknown): ContactRelayValidation {
if (typeof body!== 'object' || body === null || Array.isArray(body)) {
return { ok: false, error: 'リクエスト形式が不正です'};
}
const record = body as Record<string, unknown>;

const eventId = typeof record.eventId === 'string'? record.eventId.trim(): '';
if (!eventId) return { ok: false, error: 'eventId が必要です'};

const replyTo = typeof record.replyTo === 'string'? record.replyTo.trim(): '';
if (!replyTo) return { ok: false, error: 'replyTo が必要です'};
if (!EMAIL_PATTERN.test(replyTo)) {
return { ok: false, error: 'replyTo の形式が不正です'};
}

const subject = typeof record.subject === 'string'? record.subject.trim(): '';
if (!subject) return { ok: false, error: 'subject が必要です'};
if (subject.length > CONTACT_SUBJECT_MAX) {
return { ok: false, error: `subject は${CONTACT_SUBJECT_MAX}文字以内で指定してください`};
}

const bodyText = typeof record.body === 'string'? record.body.trim(): '';
if (!bodyText) return { ok: false, error: 'body が必要です'};
if (bodyText.length > CONTACT_BODY_MAX) {
return { ok: false, error: `body は${CONTACT_BODY_MAX}文字以内で指定してください`};
}

const visitorName = optionalText(record.visitorName, CONTACT_VISITOR_NAME_MAX);
if (typeof record.visitorName === 'string' && record.visitorName.trim().length > CONTACT_VISITOR_NAME_MAX) {
return { ok: false, error: `visitorName は${CONTACT_VISITOR_NAME_MAX}文字以内で指定してください`};
}
const siteName = optionalText(record.siteName, CONTACT_SITE_NAME_MAX);

return {
ok: true,
input: { eventId, visitorName, replyTo, subject, body: bodyText, siteName},
};
}

/**
* 特商法表記のメールアドレスを宛先として返す（純粋関数）。
* 未設定・空なら null（= アカウントメールへフォールバック）。
*/
export function contactDestinationFromEvent(event: EventConfig): string | null {
const email = event.siteSettings?.legal?.tokusho?.email;
if (typeof email!== 'string') return null;
const trimmed = email.trim();
return trimmed && EMAIL_PATTERN.test(trimmed)? trimmed: null;
}

function escapeHtml(value: string): string {
return value
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;')
.replace(/'/g, '&#39;');
}

/** 中継メールの件名・本文を組み立てる（純粋関数）。 */
export function buildContactMail(
input: ContactRelayInput,
eventName: string,
): { subject: string; html: string; text: string} {
const siteLabel = input.siteName?? eventName;
const subject = `${siteLabel}：${input.subject}`;
const nameLine = input.visitorName? `お名前: ${input.visitorName}\n`: '';
const text =
`特設サイトのお問い合わせフォームから送信されました。\n\n` +
nameLine +
`返信先: ${input.replyTo}\n` +
`件名: ${input.subject}\n\n` +
`${input.body}\n\n` +
`※ このメールにそのまま返信すると、問い合わせた方へ直接届きます。`;
const html =
`<p>特設サイトのお問い合わせフォームから送信されました。</p>` +
(input.visitorName? `<p>お名前: ${escapeHtml(input.visitorName)}</p>`: '') +
`<p>返信先: ${escapeHtml(input.replyTo)}</p>` +
`<p>件名: ${escapeHtml(input.subject)}</p>` +
`<p>${escapeHtml(input.body).replace(/\n/g, '<br>')}</p>` +
`<p>※ このメールにそのまま返信すると、問い合わせた方へ直接届きます。</p>`;
return { subject, html, text};
}

/**
* イベント単位のレート制限を1件消費する。
* 制限内なら null、上限超過なら再試行までの秒数。
* Firestore 障害時は fail-closed（60秒）で拒否する。
*/
export async function consumeContactRelayRateLimit(
eventId: string,
now: number = Date.now(),
): Promise<number | null> {
const ref = db.collection(CONTACT_RELAY_LIMITS_COLLECTION).doc(eventId);
try {
return await db.runTransaction(async (transaction) => {
const snapshot = await transaction.get(ref);
const data = snapshot.data();
const resetAt = data?.resetAt?.toMillis?.() || 0;

if (!snapshot.exists || resetAt <= now) {
transaction.set(ref, {
count: 1,
resetAt: new Date(now + RATE_LIMIT_WINDOW_MS),
updatedAt: new Date(now),
});
return null;
}

if (Number(data?.count || 0) >= CONTACT_RELAY_LIMIT_PER_HOUR) {
return Math.max(1, Math.ceil((resetAt - now) / 1000));
}

transaction.update(ref, {
count: Number(data?.count || 0) + 1,
updatedAt: new Date(now),
});
return null;
});
} catch (error) {
console.error('[contact-relay] レート制限チェックに失敗したためリクエストを拒否します:', error);
return 60;
}
}

export interface ContactRelayDeps {
loadEvent?: (eventId: string) => Promise<EventConfig | null>;
resolveAccountEmail?: (ownerUid: string) => Promise<string | null>;
sendMail?: typeof sendEmail;
consumeRateLimit?: (eventId: string) => Promise<number | null>;
}

async function defaultResolveAccountEmail(ownerUid: string): Promise<string | null> {
try {
const user = await authAdmin.getUser(ownerUid);
return user.email?? null;
} catch {
return null;
}
}

export type ContactRelayResult =
| { ok: true; status: 200}
| { ok: false; status: 404 | 429 | 502; error: string; retryAfterSeconds?: number};

/** 中継本体。宛先解決 → レート制限 → 送信の順に行う。 */
export async function relayContact(
input: ContactRelayInput,
deps: ContactRelayDeps = {},
): Promise<ContactRelayResult> {
const loadEvent = deps.loadEvent?? getEvent;
const resolveAccountEmail = deps.resolveAccountEmail?? defaultResolveAccountEmail;
const sendMail = deps.sendMail?? sendEmail;
const consumeRateLimit = deps.consumeRateLimit?? consumeContactRelayRateLimit;

const event = await loadEvent(input.eventId);
if (!event) {
return { ok: false, status: 404, error: 'イベントが見つかりません'};
}

const retryAfter = await consumeRateLimit(input.eventId);
if (retryAfter!== null) {
return {
ok: false,
status: 429,
error: '送信が集中しています。しばらくしてからお試しください',
retryAfterSeconds: retryAfter,
};
}

const destination =
contactDestinationFromEvent(event)?? (await resolveAccountEmail(event.ownerUid));
if (!destination) {
return { ok: false, status: 502, error: '主催者のメールアドレスが取得できませんでした'};
}

const mail = buildContactMail(input, event.name);
const result = await sendMail({
to: destination,
subject: mail.subject,
html: mail.html,
text: mail.text,
replyTo: input.replyTo,
template: 'hatsumode',
});
if (!result.success) {
return { ok: false, status: 502, error: 'メール送信に失敗しました'};
}
return { ok: true, status: 200};
}
