// lib/ads-applications.ts
// Push-taro 初詣 の広告主応募（特設サイトの「広告掲載について」から）。
//
// 流れ（2026-12-11 Ishii）:
// - 主催者が広告管理で応募フォームを出す（event.adsApplicationEnabled）。
// 本家特設サイトは公開ペイロードの adsApplicationEnabled を見て
// ボタンを出し、申し込みを POST /api/events/{eventId}/ads-applications
// へ送る。
// - 申し込みで広告主アカウント（kind 'advertiser'）を作り、ログイン用
// パスワードを発行する。主催者と申込者の両方にメールが届き、
// 申込者メールにはパスワードが入る。
// - 主催者の Stripe（集金オプション＋キー設定済み）があり、広告料金
// （event.adsPrice）が有料の間は、申込者メールに Stripe の支払い
// リンク（既存の店舗課金 Checkout 発行を一括払いで流用）も入る。
// 支払いが終わるまでアカウントはログインできない
// （exhibitor.loginEnabled: false）。Webhook で支払い完了を受けたら
// 有効化し、広告主と主催者に支払い完了メールを送る。
// - Stripe が無い／料金が無料・未設定の間は、申し込みだけで
// アカウントが使える（支払いリンクなし）。
// 申し込み記録は events/{eventId}/adsApplications に残し、広告管理の
// 申し込み一覧に出す。
import { authAdmin, db} from './firebase-admin';
import type { EventConfig} from './event';
import { getEvent} from './event-store';
import { contactDestinationFromEvent} from './contact-relay';
import {
advertiserLoginUrl,
registerExhibitorWithAccessCode,
setExhibitorLoginEnabled,
} from './exhibitor-access';
import {
isBillingPaymentConfigured,
startShopBilling,
type StripeWebhookEventLike,
} from './event-billing';
import { setAdPayment} from './event-ads';
import { findOrganizerByOwnerUid} from './organizers';
import { sendEmail} from './mailer';

export const ADS_APPLICATIONS_COLLECTION = 'adsApplications';

export const ADS_APPLICATION_LIMITS = {
companyName: 100,
contactName: 50,
phone: 30,
message: 2000,
} as const;

/** 申し込みの状態。awaiting_payment の間はアカウントが使えない。 */
export type AdsApplicationStatus = 'awaiting_payment' | 'active';

export interface AdsApplication {
id: string;
companyName: string;
contactName: string;
email: string;
phone: string | null;
message: string | null;
exhibitorId: string;
status: AdsApplicationStatus;
/** 請求金額（円）。支払い不要なら null */
amount: number | null;
/** Stripe 支払いページ URL。未発行・不要なら null */
checkoutUrl: string | null;
createdAt: string;
paidAt: string | null;
}

export interface AdsApplicationInput {
companyName: string;
contactName: string;
email: string;
phone: string | null;
message: string | null;
}

export type ValidateAdsApplicationResult =
| { ok: true; input: AdsApplicationInput}
| { ok: false; error: string};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requiredText(
value: unknown,
label: string,
max: number,
): { ok: true; value: string} | { ok: false; error: string} {
if (typeof value!== 'string' ||!value.trim()) {
return { ok: false, error: `${label}を入力してください`};
}
const trimmed = value.trim();
if (trimmed.length > max) {
return { ok: false, error: `${label}は${max}文字以内で入力してください`};
}
return { ok: true, value: trimmed};
}

function optionalText(
value: unknown,
label: string,
max: number,
): { ok: true; value: string | null} | { ok: false; error: string} {
if (value === undefined || value === null) return { ok: true, value: null};
if (typeof value!== 'string') {
return { ok: false, error: `${label}の形式が不正です`};
}
const trimmed = value.trim();
if (!trimmed) return { ok: true, value: null};
if (trimmed.length > max) {
return { ok: false, error: `${label}は${max}文字以内で入力してください`};
}
return { ok: true, value: trimmed};
}

/** 申し込み入力の検証と正規化（純粋関数）。 */
export function validateAdsApplicationInput(
body: unknown,
): ValidateAdsApplicationResult {
if (typeof body!== 'object' || body === null || Array.isArray(body)) {
return { ok: false, error: 'リクエスト形式が不正です'};
}
const record = body as Record<string, unknown>;
const companyName = requiredText(
record.companyName,
'会社名・屋号',
ADS_APPLICATION_LIMITS.companyName,
);
if (!companyName.ok) return companyName;
const contactName = requiredText(
record.contactName,
'担当者名',
ADS_APPLICATION_LIMITS.contactName,
);
if (!contactName.ok) return contactName;
const email = requiredText(record.email, 'メールアドレス', 254);
if (!email.ok) return email;
if (!EMAIL_PATTERN.test(email.value)) {
return { ok: false, error: 'メールアドレスの形式が正しくありません'};
}
const phone = optionalText(record.phone, '電話番号', ADS_APPLICATION_LIMITS.phone);
if (!phone.ok) return phone;
const message = optionalText(
record.message,
'メッセージ',
ADS_APPLICATION_LIMITS.message,
);
if (!message.ok) return message;
return {
ok: true,
input: {
companyName: companyName.value,
contactName: contactName.value,
email: email.value.toLowerCase(),
phone: phone.value,
message: message.value,
},
};
}

/**
* 申し込みに Stripe 支払いが必要かどうか（純粋関数）。
* 集金オプションが有効で Stripe キーが設定済み、かつ広告料金が
* 有料（adsPrice > 0）のときだけ支払いを求める。料金が無料・未設定、
* または Stripe が無い間は申し込みだけでアカウントが使える。
*/
export function adsApplicationPaymentRequired(input: {
adsPrice: number | null;
billingOptionEnabled: boolean;
stripeConfigured: boolean;
}): boolean {
return (
input.billingOptionEnabled &&
input.stripeConfigured &&
input.adsPrice!== null &&
input.adsPrice > 0
);
}

// ─── メール文面（純粋関数） ───

function escapeHtml(value: string): string {
return value
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;');
}

/** 申込者への申し込み確認メール。パスワードと（あれば）支払いリンク入り。 */
export function buildAdsApplicationApplicantEmail(input: {
eventName: string;
eventId: string;
companyName: string;
contactName: string;
email: string;
accessCode: string;
amount: number | null;
checkoutUrl: string | null;
}): { subject: string; html: string} {
const paymentPart =
input.amount!== null
? input.checkoutUrl
? `<p>広告料金 ${input.amount.toLocaleString()}円 のお支払いが完了すると、ログインできるようになります。下記の支払いページからお支払いください。</p><p>支払いページ: <a href="${escapeHtml(input.checkoutUrl)}">${escapeHtml(input.checkoutUrl)}</a></p>`
: `<p>広告料金 ${input.amount.toLocaleString()}円 のお支払い方法は、主催者からあらためてご案内します。お支払いが完了すると、ログインできるようになります。</p>`
: `<p>下記のログイン画面から、メールアドレスとパスワードでログインできます。</p>`;
return {
subject: `広告掲載のお申し込みを受け付けました`,
html: `
<p>${escapeHtml(input.companyName)} ${escapeHtml(input.contactName)} 様</p>
<p>「${escapeHtml(input.eventName)}」への広告掲載のお申し込みを受け付けました。</p>
${paymentPart}
<p>ログインID: ${escapeHtml(input.email)}</p>
<p>パスワード: <strong>${escapeHtml(input.accessCode)}</strong></p>
<p>ログイン画面: ${escapeHtml(advertiserLoginUrl(input.eventId))}</p>
<p>※パスワードは他の人に教えないでください。</p>
<p>※このメールに心当たりがない場合は、破棄していただいて構いません。</p>
`,
};
}

/** 主催者への申し込み通知メール。 */
export function buildAdsApplicationOrganizerEmail(input: {
eventName: string;
application: AdsApplicationInput;
amount: number | null;
}): { subject: string; html: string} {
const a = input.application;
return {
subject: `広告申し込みがありました`,
html: `
<p>特設サイトの広告掲載フォームから申し込みがありました。</p>
<p>会社名・屋号: ${escapeHtml(a.companyName)}</p>
<p>担当者名: ${escapeHtml(a.contactName)}</p>
<p>メールアドレス: ${escapeHtml(a.email)}</p>
${a.phone? `<p>電話番号: ${escapeHtml(a.phone)}</p>`: ''}
${a.message? `<p>メッセージ:<br>${escapeHtml(a.message).replace(/\n/g, '<br>')}</p>`: ''}
<p>${input.amount!== null? `広告料金 ${input.amount.toLocaleString()}円 の支払い待ちです。支払いが完了するとアカウントが使えるようになります。`: '支払いは不要のため、アカウントはすぐに使える状態です。'}</p>
<p>申し込みの詳細は広告管理の申し込み一覧で確認できます。</p>
`,
};
}

/** 支払い完了メール（広告主向け）。 */
export function buildAdsApplicationPaidApplicantEmail(input: {
eventName: string;
eventId: string;
companyName: string;
contactName: string;
email: string;
amount: number | null;
}): { subject: string; html: string} {
return {
subject: `広告料金のお支払いが完了しました`,
html: `
<p>${escapeHtml(input.companyName)} ${escapeHtml(input.contactName)} 様</p>
<p>「${escapeHtml(input.eventName)}」の広告料金${input.amount!== null? ` ${input.amount.toLocaleString()}円`: ''}のお支払いが完了しました。</p>
<p>申し込み時のメールに記載のパスワードで、下記のログイン画面からログインできます。</p>
<p>ログインID: ${escapeHtml(input.email)}</p>
<p>ログイン画面: ${escapeHtml(advertiserLoginUrl(input.eventId))}</p>
`,
};
}

/** 支払い完了メール（主催者向け）。 */
export function buildAdsApplicationPaidOrganizerEmail(input: {
eventName: string;
companyName: string;
contactName: string;
email: string;
amount: number | null;
}): { subject: string; html: string} {
return {
subject: `広告料金の支払いが完了しました`,
html: `
<p>広告申し込みの支払いが完了し、アカウントが使えるようになりました。</p>
<p>会社名・屋号: ${escapeHtml(input.companyName)}</p>
<p>担当者名: ${escapeHtml(input.contactName)}</p>
<p>メールアドレス: ${escapeHtml(input.email)}</p>
${input.amount!== null? `<p>金額: ${input.amount.toLocaleString()}円</p>`: ''}
`,
};
}

// ─── 依存（テストで差し替え可能） ───

export interface AdsApplicationsDeps {
loadEvent(eventId: string): Promise<EventConfig | null>;
findOrganizer(ownerUid: string): Promise<{
contractId: string;
billingOptionEnabled: boolean;
} | null>;
stripeConfigured(contractId: string): Promise<boolean>;
registerAdvertiser(input: {
eventId: string;
companyName: string;
email: string;
eventName: string;
loginEnabled: boolean;
}): Promise<{ exhibitorId: string; accessCode: string}>;
createApplication(
eventId: string,
fields: Omit<AdsApplication, 'id'>,
): Promise<string>;
updateApplication(
eventId: string,
applicationId: string,
fields: Partial<AdsApplication>,
): Promise<void>;
listApplications(eventId: string): Promise<AdsApplication[]>;
startPayment(input: {
contractId: string;
eventId: string;
exhibitorId: string;
exhibitorName: string;
amount: number;
}): Promise<string | null>;
resolveOrganizerEmail(event: EventConfig): Promise<string | null>;
sendMail(args: {
to: string;
subject: string;
html: string;
replyTo?: string;
}): Promise<{ success: boolean}>;
setLoginEnabled(
eventId: string,
exhibitorId: string,
enabled: boolean,
): Promise<void>;
markAdPaid(eventId: string, exhibitorId: string): Promise<void>;
}

function applicationsRef(eventId: string) {
return db
.collection('events')
.doc(eventId)
.collection(ADS_APPLICATIONS_COLLECTION);
}

function toAdsApplication(
id: string,
data: FirebaseFirestore.DocumentData,
): AdsApplication {
return {
id,
companyName: String(data.companyName?? ''),
contactName: String(data.contactName?? ''),
email: String(data.email?? ''),
phone: typeof data.phone === 'string' && data.phone? data.phone: null,
message:
typeof data.message === 'string' && data.message? data.message: null,
exhibitorId: String(data.exhibitorId?? ''),
status: data.status === 'awaiting_payment'? 'awaiting_payment': 'active',
amount: typeof data.amount === 'number'? data.amount: null,
checkoutUrl:
typeof data.checkoutUrl === 'string' && data.checkoutUrl
? data.checkoutUrl
: null,
createdAt: typeof data.createdAt === 'string'? data.createdAt: '',
paidAt: typeof data.paidAt === 'string' && data.paidAt? data.paidAt: null,
};
}

const defaultDeps: AdsApplicationsDeps = {
loadEvent: (eventId) => getEvent(eventId),
findOrganizer: async (ownerUid) => {
const organizer = await findOrganizerByOwnerUid(ownerUid);
return organizer
? {
contractId: organizer.contractId,
billingOptionEnabled: organizer.billingOptionEnabled,
}
: null;
},
stripeConfigured: async (contractId) =>
// 従来のキー保存済み、または Connect 接続済みで決済可能なら支払いを受け付けられる
await isBillingPaymentConfigured(db, contractId),
registerAdvertiser: async (input) => {
const result = await registerExhibitorWithAccessCode({
eventId: input.eventId,
name: input.companyName,
email: input.email,
kind: 'advertiser',
eventName: input.eventName,
loginEnabled: input.loginEnabled,
// パスワードは申し込み確認メールに同梱するため、通常の
// パスワード通知メールは送らない。
sendPasswordEmail: false,
});
return { exhibitorId: result.exhibitorId, accessCode: result.accessCode};
},
createApplication: async (eventId, fields) => {
const ref = applicationsRef(eventId).doc();
await ref.set(fields);
return ref.id;
},
updateApplication: async (eventId, applicationId, fields) => {
await applicationsRef(eventId).doc(applicationId).update(fields);
},
listApplications: async (eventId) => {
const snap = await applicationsRef(eventId).get();
return snap.docs
.map((doc) => toAdsApplication(doc.id, doc.data()))
.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
},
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
return result.ok? result.checkoutUrl: null;
},
resolveOrganizerEmail: async (event) => {
const fromSite = contactDestinationFromEvent(event);
if (fromSite) return fromSite;
try {
const user = await authAdmin.getUser(event.ownerUid);
return user.email?? null;
} catch {
return null;
}
},
sendMail: async (args) => {
const result = await sendEmail({...args, template: 'hatsumode'});
return { success: result.success};
},
setLoginEnabled: (eventId, exhibitorId, enabled) =>
setExhibitorLoginEnabled({ eventId, exhibitorId, enabled}),
markAdPaid: async (eventId, exhibitorId) => {
await setAdPayment(eventId, exhibitorId, 'paid', '広告主応募のStripe支払い', {
        source: 'stripe',
      });
},
};

export class AdsApplicationError extends Error {
readonly status: number;
constructor(message: string, status = 400) {
super(message);
this.name = 'AdsApplicationError';
this.status = status;
}
}

export interface SubmitAdsApplicationResult {
applicationId: string;
exhibitorId: string;
paymentRequired: boolean;
checkoutUrl: string | null;
}

/**
* 申し込みの受付本体。
* - 応募フォームがオフのイベントでは 404（存在を隠す）。
* - 広告主アカウントを作り、支払いが要る間はログイン不可で置く。
* - メールはベストエフォート（失敗しても申し込みは成立する）。
*/
export async function submitAdsApplication(
eventId: string,
input: AdsApplicationInput,
deps: AdsApplicationsDeps = defaultDeps,
): Promise<SubmitAdsApplicationResult> {
const event = await deps.loadEvent(eventId);
if (!event ||!event.adsApplicationEnabled) {
throw new AdsApplicationError('広告の申し込みは受け付けていません', 404);
}
const organizer = await deps.findOrganizer(event.ownerUid);
const stripeConfigured =
organizer?.billingOptionEnabled === true
? await deps.stripeConfigured(organizer.contractId)
: false;
const paymentRequired = adsApplicationPaymentRequired({
adsPrice: event.adsPrice,
billingOptionEnabled: organizer?.billingOptionEnabled === true,
stripeConfigured,
});
const amount = paymentRequired? event.adsPrice: null;

const registered = await deps.registerAdvertiser({
eventId,
companyName: input.companyName,
email: input.email,
eventName: event.name,
loginEnabled:!paymentRequired,
});

const applicationId = await deps.createApplication(eventId, {
companyName: input.companyName,
contactName: input.contactName,
email: input.email,
phone: input.phone,
message: input.message,
exhibitorId: registered.exhibitorId,
status: paymentRequired? 'awaiting_payment': 'active',
amount,
checkoutUrl: null,
createdAt: new Date().toISOString(),
paidAt: null,
});

let checkoutUrl: string | null = null;
if (paymentRequired && organizer && amount!== null) {
try {
checkoutUrl = await deps.startPayment({
contractId: organizer.contractId,
eventId,
exhibitorId: registered.exhibitorId,
exhibitorName: input.companyName,
amount,
});
} catch (error) {
console.error('[ads-applications] payment link failed:', error);
}
if (checkoutUrl) {
await deps.updateApplication(eventId, applicationId, { checkoutUrl});
}
}

const applicantMail = buildAdsApplicationApplicantEmail({
eventName: event.name,
eventId,
companyName: input.companyName,
contactName: input.contactName,
email: input.email,
accessCode: registered.accessCode,
amount,
checkoutUrl,
});
try {
await deps.sendMail({ to: input.email,...applicantMail});
} catch (error) {
console.error('[ads-applications] applicant email failed:', error);
}

const organizerEmail = await deps.resolveOrganizerEmail(event);
if (organizerEmail) {
const organizerMail = buildAdsApplicationOrganizerEmail({
eventName: event.name,
application: input,
amount,
});
try {
await deps.sendMail({
to: organizerEmail,
...organizerMail,
replyTo: input.email,
});
} catch (error) {
console.error('[ads-applications] organizer email failed:', error);
}
}

return {
applicationId,
exhibitorId: registered.exhibitorId,
paymentRequired,
checkoutUrl,
};
}

/** 広告管理の申し込み一覧（新しい順）。 */
export async function listAdsApplications(
eventId: string,
deps: AdsApplicationsDeps = defaultDeps,
): Promise<AdsApplication[]> {
return deps.listApplications(eventId);
}

/**
* Stripe Webhook の支払い完了を広告主応募へ反映する。
* 対象は metadata（eventId / exhibitorId）で特定し、支払い待ちの
* 申し込みがあるときだけ有効化＋完了メールを送る（再送では二重に
* 送らない）。対象でなければ false。
*/
export async function handleAdsApplicationStripePayment(
event: StripeWebhookEventLike,
deps: AdsApplicationsDeps = defaultDeps,
): Promise<boolean> {
const object = (event.data?.object?? {}) as Record<string, unknown>;
const metadata =
typeof object.metadata === 'object' && object.metadata!== null
? (object.metadata as Record<string, unknown>)
: null;
const eventId =
typeof metadata?.eventId === 'string'? metadata.eventId: null;
const exhibitorId =
typeof metadata?.exhibitorId === 'string'? metadata.exhibitorId: null;
if (!eventId ||!exhibitorId) return false;

const isPaid =
(event.type === 'checkout.session.completed' &&
(object.payment_status === 'paid' ||
object.payment_status === 'no_payment_required')) ||
event.type === 'invoice.paid';
if (!isPaid) return false;

const applications = await deps.listApplications(eventId);
const application = applications.find(
(a) => a.exhibitorId === exhibitorId && a.status === 'awaiting_payment',
);
if (!application) return false;

const eventConfig = await deps.loadEvent(eventId);
const eventName = eventConfig?.name?? '';

await deps.updateApplication(eventId, application.id, {
status: 'active',
paidAt: new Date().toISOString(),
});
await deps.setLoginEnabled(eventId, exhibitorId, true);
try {
await deps.markAdPaid(eventId, exhibitorId);
} catch (error) {
console.error('[ads-applications] markAdPaid failed:', error);
}

const applicantMail = buildAdsApplicationPaidApplicantEmail({
eventName,
eventId,
companyName: application.companyName,
contactName: application.contactName,
email: application.email,
amount: application.amount,
});
try {
await deps.sendMail({ to: application.email,...applicantMail});
} catch (error) {
console.error('[ads-applications] paid applicant email failed:', error);
}
if (eventConfig) {
const organizerEmail = await deps.resolveOrganizerEmail(eventConfig);
if (organizerEmail) {
const organizerMail = buildAdsApplicationPaidOrganizerEmail({
eventName,
companyName: application.companyName,
contactName: application.contactName,
email: application.email,
amount: application.amount,
});
try {
await deps.sendMail({
to: organizerEmail,
...organizerMail,
replyTo: application.email,
});
} catch (error) {
console.error('[ads-applications] paid organizer email failed:', error);
}
}
}
return true;
}
