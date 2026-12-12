// lib/exhibitor-access.ts
// 出店者ログインの「イベント専用アクセスコード」基盤。
//
// 決定（2026-11-10 Ishii、仕様メモ「出店者ログインの作り直し」）:
// 出店者は Firebase Auth に入れない。Auth のアカウントは契約者（主催者）
// だけ。出店者の頭の中は「イベントごと・主催者ごと」なので、ログイン資格も
// イベントごとに独立させる:
// - 出店者は events/{eventId}/exhibitors/{id} ドキュメントにメールアドレスと
// アクセスコード（ハッシュ化して accessCode フィールドに保存）を持つ。
// 画面上の表記は「パスワード」。
// - 登録時にイベント専用コードを発行し、メールで出店者へ渡す。同じ人が別
// イベントに出店すれば別ドキュメント・別コードで、互いに影響しない。
// - ログインはメール＋コードをサーバーで照合し、通ればそのイベント専用の
// カスタムトークン（合成 uid + クレーム）でセッション化する。
// - 再発行はフィールドの書き換えだけ。旧コードはその場で失効する。
// - イベント終了時はコレクションごとリセット（Auth 側の削除作業なし）。
//
// 旧方式（PR #36: Auth アカウント自動作成＋パスワード設定リンク招待、
// lib/exhibitor-account.ts）はこの方式に置き換えて廃止した。
import {
randomBytes,
scrypt,
timingSafeEqual,
} from 'node:crypto';
import { FieldValue} from 'firebase-admin/firestore';
import { db} from './firebase-admin';
import {
EVENT_EXHIBITORS_COLLECTION,
createExhibitor,
listCoupons,
parseExhibitorKind,
type EventExhibitor,
type ExhibitorKind,
} from './event-coupon';
import {
BILLING_PAYMENTS_COLLECTION,
getShopBilling,
} from './event-billing';
import { getAdPlacement, getShopAd } from './event-ads';
import { resolveLocale, type Locale} from './i18n';
import { sendEmail} from './mailer';
import { APP_ORIGIN, resolveAppOrigin } from './app-origin';

function scryptAsync(
  secret: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, keylen, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

// ─── コードの生成 ───

// 読み間違えやすい文字（0/O、1/I/L）を除いた英数字。
export const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ACCESS_CODE_LENGTH = 10;

/**
* アクセスコードを生成する。アルファベット長で割り切れる範囲までの
* バイトだけを使って偏りを無くす（リジェクションサンプリング）。
*/
export function generateAccessCode(
random: (size: number) => Buffer = randomBytes,
): string {
const alphabet = ACCESS_CODE_ALPHABET;
const limit = 256 - (256 % alphabet.length);
let code = '';
while (code.length < ACCESS_CODE_LENGTH) {
const bytes = random(ACCESS_CODE_LENGTH - code.length + 8);
for (const byte of bytes) {
if (byte >= limit) continue;
code += alphabet[byte % alphabet.length];
if (code.length >= ACCESS_CODE_LENGTH) break;
}
}
return code;
}

/** 入力されたコードの正規化（前後空白を取り除き大文字に揃える）。 */
export function normalizeAccessCode(raw: string): string {
return raw.trim().toUpperCase();
}

// ─── ハッシュ化と照合 ───

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const SALT_BYTES = 16;

// 保存形式: scrypt$<N>$<r>$<p>$<salt base64url>$<hash base64url>
// パラメータも一緒に持たせ、将来の強度変更に耐える形にする。
export async function hashAccessCode(code: string): Promise<string> {
const salt = randomBytes(SALT_BYTES);
const derived = (await scryptAsync(code, salt, SCRYPT_KEYLEN, {
N: SCRYPT_N,
r: SCRYPT_R,
p: SCRYPT_P,
})) as Buffer;
return [
'scrypt',
String(SCRYPT_N),
String(SCRYPT_R),
String(SCRYPT_P),
salt.toString('base64url'),
derived.toString('base64url'),
].join('$');
}

/**
* 照合（タイミング安全な比較）。保存値が無い・壊れている場合は false。
* 保存値側のパラメータが想定外に大きい場合は DoS 回避のため照合しない。
*/
export async function verifyAccessCode(
code: string,
stored: string | null | undefined,
): Promise<boolean> {
if (!stored) return false;
const parts = stored.split('$');
if (parts.length!== 6 || parts[0]!== 'scrypt') return false;
const N = Number(parts[1]);
const r = Number(parts[2]);
const p = Number(parts[3]);
if (!Number.isInteger(N) || N <= 1 || N > 2 ** 20 || (N & (N - 1))!== 0) {
return false;
}
if (!Number.isInteger(r) || r < 1 || r > 16) return false;
if (!Number.isInteger(p) || p < 1 || p > 16) return false;
const salt = Buffer.from(parts[4], 'base64url');
const expected = Buffer.from(parts[5], 'base64url');
if (salt.length === 0 || salt.length > 64) return false;
if (expected.length === 0 || expected.length > 64) return false;
try {
const derived = (await scryptAsync(code, salt, expected.length, {
N,
r,
p,
})) as Buffer;
return timingSafeEqual(derived, expected);
} catch {
return false;
}
}

/**
* 出店者が存在しない場合のタイミング均一化用ダミー。照合時間の差で
* 「そのメールが登録されているか」を推測されないようにするためのもので、
* 実際のコードとは一致しない（生成時の入力は破棄済み）。
*/
const DUMMY_ACCESS_CODE_HASH =
'scrypt$16384$8$1$mmV4w7GCRl8JUvzfPkJDYw$jAhcM__gqKRn5yNkGFL4mVlGChUCkzzhadXAPOIzvpE';

// ─── メールアドレス ───

export function normalizeExhibitorEmail(raw: string): string {
return raw.trim().toLowerCase();
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidExhibitorEmail(email: string): boolean {
return email.length > 0 && email.length <= 254 && EMAIL_PATTERN.test(email);
}

// ─── セッション ───

// 合成 uid の組み立て・分解は lib/exhibitor-session-uid.ts に置く
// （クライアント画面と形式を共有するため）。従来どおりこのモジュール
// からも公開する。
export { exhibitorSessionUid } from './exhibitor-session-uid';

// ─── エラー ───

/** ルート側でそのまま返せる日本語メッセージと HTTP ステータスを持つエラー。 */
export class ExhibitorAccessError extends Error {
readonly status: number;

constructor(message: string, status = 400) {
super(message);
this.name = 'ExhibitorAccessError';
this.status = status;
}
}

// ─── 保存層 ───

export interface StoredExhibitorAccess {
id: string;
name: string;
email: string | null;
/** エンコード済みハッシュ。未発行なら null。 */
accessCodeHash: string | null;
/**
* ログインできるかどうか。広告主応募で支払い待ちの間だけ false。
* 項目が無い既存ドキュメントは true（従来どおり）。
*/
loginEnabled: boolean;
/** アカウントの種類。メール文面の表記（出店者／広告主）の出し分け用。 */
kind?: ExhibitorKind;
}

/** このモジュールが使う保存層の最小インターフェース（テストで差し替え可能にする）。 */
export interface ExhibitorAccessStore {
findByEmail(
eventId: string,
email: string,
): Promise<StoredExhibitorAccess | null>;
getById(
eventId: string,
exhibitorId: string,
): Promise<StoredExhibitorAccess | null>;
createExhibitor(
eventId: string,
input: {
name: string;
email: string;
lang: Locale;
kind?: ExhibitorKind;
imageUrl?: string | null;
},
): Promise<{ id: string}>;
setAccessCodeHash(
eventId: string,
exhibitorId: string,
encodedHash: string,
): Promise<void>;
setEmail(eventId: string, exhibitorId: string, email: string): Promise<void>;
/** ログイン可否の切り替え（広告主応募の支払い待ち／完了で使う）。 */
setLoginEnabled(
eventId: string,
exhibitorId: string,
enabled: boolean,
): Promise<void>;
/** 主催者の編集: 名前・メール・種類（と、指定されたときだけ写真URL）を
 * 書き換える（accessCode は触らない）。 */
updateExhibitor(
eventId: string,
exhibitorId: string,
fields: {
name: string;
email: string;
kind: ExhibitorKind;
imageUrl?: string | null;
},
): Promise<void>;
/** ドキュメント自体の削除。履歴ガードは呼び出し側（deleteExhibitorByOrganizer）。 */
removeExhibitor(eventId: string, exhibitorId: string): Promise<void>;
}

function exhibitorsRef(eventId: string) {
return db
.collection('events')
.doc(eventId)
.collection(EVENT_EXHIBITORS_COLLECTION);
}

function mapStored(
id: string,
data: Record<string, unknown>,
): StoredExhibitorAccess {
return {
id,
name: String(data.name?? ''),
email:
typeof data.email === 'string' && data.email
? normalizeExhibitorEmail(data.email)
: null,
accessCodeHash:
typeof data.accessCode === 'string' && data.accessCode
? data.accessCode
: null,
loginEnabled: data.loginEnabled !== false,
kind: parseExhibitorKind(data.kind),
};
}

export const firestoreExhibitorAccessStore: ExhibitorAccessStore = {
async findByEmail(eventId, email) {
const snap = await exhibitorsRef(eventId)
.where('email', '==', email)
.limit(1)
.get();
if (snap.empty) return null;
const doc = snap.docs[0];
return mapStored(doc.id, doc.data());
},
async getById(eventId, exhibitorId) {
const doc = await exhibitorsRef(eventId).doc(exhibitorId).get();
if (!doc.exists) return null;
return mapStored(doc.id, doc.data()!);
},
async createExhibitor(eventId, input) {
const exhibitor: EventExhibitor = await createExhibitor(eventId, input);
return { id: exhibitor.id};
},
async setAccessCodeHash(eventId, exhibitorId, encodedHash) {
await exhibitorsRef(eventId)
.doc(exhibitorId)
.update({ accessCode: encodedHash, accessCodeUpdatedAt: FieldValue.serverTimestamp()});
},
async setEmail(eventId, exhibitorId, email) {
await exhibitorsRef(eventId).doc(exhibitorId).update({ email});
},
async setLoginEnabled(eventId, exhibitorId, enabled) {
await exhibitorsRef(eventId)
.doc(exhibitorId)
.update({ loginEnabled: enabled});
},
async updateExhibitor(eventId, exhibitorId, fields) {
// accessCode（パスワードのハッシュ）は項目に含めないので、編集しても
// 発行済みパスワードはそのまま使える。chatActive や ad も同じドキュメント
// の項目だが、ここでは触らない（編集対象は名前・メール・種類と、
// 指定されたときだけ写真URL）。
const update: Record<string, unknown> = {
name: fields.name,
email: fields.email,
kind: fields.kind,
};
if (fields.imageUrl !== undefined) update.imageUrl = fields.imageUrl;
await exhibitorsRef(eventId).doc(exhibitorId).update(update);
},
async removeExhibitor(eventId, exhibitorId) {
await exhibitorsRef(eventId).doc(exhibitorId).delete();
},
};

// ─── アプリの origin と消込ページ URL ───

// origin の実体は共有 lib（lib/app-origin）に切り出した。主催者コンソール
// （クライアント側）でも参拝者ページ URL を組み立てるため、サーバー専用
// コードを含まない場所に置く。既存の import 互換のため、ここからも公開する。
export { APP_ORIGIN, resolveAppOrigin };

/** 出店者の消込（ログイン）ページ URL。メール本文に載せて出店者に渡す。 */
export function exhibitorRedeemUrl(eventId: string): string {
return `${resolveAppOrigin()}/e/${encodeURIComponent(eventId)}/redeem`;
}

/**
* 広告主のログイン入口 URL。広告主は消し込みをしないので、出店者の
* 消込ログイン画面ではなく広告主ログインの入口へ案内する。
*/
export function advertiserLoginUrl(eventId: string): string {
return `${resolveAppOrigin()}/e/${encodeURIComponent(eventId)}/advertiser`;
}

/** アカウントの種類に応じたログイン入口 URL。 */
export function exhibitorLoginUrl(
eventId: string,
kind?: ExhibitorKind,
): string {
return kind === 'advertiser'
? advertiserLoginUrl(eventId)
: exhibitorRedeemUrl(eventId);
}

// ─── メール送信 ───

export type ExhibitorMailSender = (args: {
to: string;
subject: string;
html: string;
}) => Promise<{ success: boolean; error?: string}>;

export interface ExhibitorAccessDeps {
store: ExhibitorAccessStore;
sendMail: ExhibitorMailSender;
}

const defaultDeps: ExhibitorAccessDeps = {
store: firestoreExhibitorAccessStore,
sendMail: (args) => sendEmail({ ...args, template: 'hatsumode' }),
};

function escapeHtml(value: string): string {
return value
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;');
}

function buildPasswordEmailHtml(input: {
exhibitorName: string;
eventName?: string | null;
code: string;
loginUrl: string;
reissued: boolean;
kind?: ExhibitorKind;
}): string {
const advertiser = input.kind === 'advertiser';
const roleLabel = advertiser ? '広告主' : '出店者';
const eventPart = input.eventName
? `イベント「${escapeHtml(input.eventName)}」`
: 'Push-taro 初詣 のイベント';
const lead = input.reissued
? `<p>${eventPart}の${roleLabel}ログイン用パスワードを再発行しました。今までのパスワードは使えなくなります。</p>`
: `<p>Push-taro 初詣 の主催者により、${eventPart}の${roleLabel}として登録されました。</p>`;
const usage = advertiser
? '広告の掲載・編集に使う、広告主ログインのパスワード（このイベント専用）をお知らせします。'
: 'クーポンの消し込みに使う、出店者ログインのパスワード（このイベント専用）をお知らせします。';
return `
<p>${escapeHtml(input.exhibitorName)} 様</p>
${lead}
<p>${usage}</p>
<p>ログインIDは ご登録のメールアドレスです</p>
<p>パスワード: <strong>${escapeHtml(input.code)}</strong></p>
<p>ログインURL: ${escapeHtml(input.loginUrl)}</p>
<p>${advertiser ? 'ログイン画面' : '消込ページ'}で、このメールアドレスと上記のパスワードを入力してログインしてください。パスワードはイベントごとに異なります。</p>
<p>※パスワードは他の人に教えないでください。</p>
<p>※このメールに心当たりがない場合は、破棄していただいて構いません。</p>
`;
}

/** 登録時のパスワード通知メール。文面は日本語固定、表記は「パスワード」。 */
export function buildExhibitorPasswordEmail(input: {
exhibitorName: string;
eventName?: string | null;
eventId: string;
code: string;
kind?: ExhibitorKind;
}): { subject: string; html: string} {
return {
subject:
input.kind === 'advertiser'
? '広告主ログイン用パスワードのお知らせ'
: '出店者ログイン用パスワードのお知らせ',
html: buildPasswordEmailHtml({
exhibitorName: input.exhibitorName,
eventName: input.eventName,
code: input.code,
loginUrl: exhibitorLoginUrl(input.eventId, input.kind),
reissued: false,
kind: input.kind,
}),
};
}

/** 再発行時のパスワード通知メール。 */
export function buildExhibitorPasswordReissueEmail(input: {
exhibitorName: string;
eventName?: string | null;
eventId: string;
code: string;
kind?: ExhibitorKind;
}): { subject: string; html: string} {
return {
subject:
input.kind === 'advertiser'
? '広告主ログイン用パスワード再発行のお知らせ'
: '出店者ログイン用パスワード再発行のお知らせ',
html: buildPasswordEmailHtml({
exhibitorName: input.exhibitorName,
eventName: input.eventName,
code: input.code,
loginUrl: exhibitorLoginUrl(input.eventId, input.kind),
reissued: true,
kind: input.kind,
}),
};
}

// ─── 登録 ───

export interface RegisterExhibitorResult {
exhibitorId: string;
email: string;
/** パスワード通知メールの送信に成功したか（失敗しても登録は成立する） */
mailSent: boolean;
}

/**
* AI編集経由の登録の戻り値。発行したパスワード（アクセスコード）の
* 平文を含む（registerExhibitorWithAccessCode 専用）。
*/
export interface RegisterExhibitorWithAccessCodeResult
extends RegisterExhibitorResult {
/** 発行したパスワードの平文。保存はハッシュのみで、この戻り値でしか分からない。 */
accessCode: string;
}

/**
* 登録の実体。発行したパスワードの平文も含めて返す。
* 平文を外に出してよいかは、呼び出し側の公開関数が決める。
*/
async function registerExhibitorCore(
input: {
eventId: string;
name: string;
email: string;
lang?: Locale;
kind?: ExhibitorKind;
eventName?: string | null;
imageUrl?: string | null;
/**
* false の間はログインできない状態で登録する（広告主応募の
* 支払い待ち用）。未指定はログイン可。
*/
loginEnabled?: boolean;
/**
* パスワード通知メールを送るかどうか。広告主応募のように
* 申し込みメールへパスワードを同梱する経路では false にする。
*/
sendPasswordEmail?: boolean;
},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<RegisterExhibitorWithAccessCodeResult> {
const name = input.name.trim();
if (!name) throw new ExhibitorAccessError('出店者名が必要です', 400);
const rawEmail = input.email.trim();
if (!rawEmail) throw new ExhibitorAccessError('メールアドレスが必要です', 400);
const email = normalizeExhibitorEmail(rawEmail);
if (!isValidExhibitorEmail(email)) {
throw new ExhibitorAccessError('メールアドレスの形式が正しくありません', 400);
}

const existing = await deps.store.findByEmail(input.eventId, email);
if (existing) {
throw new ExhibitorAccessError(
'そのメールアドレスはこのイベントで既に登録されています',
400,
);
}

const created = await deps.store.createExhibitor(input.eventId, {
name,
email,
lang: resolveLocale(input.lang),
kind: input.kind,
imageUrl: input.imageUrl,
});
const code = generateAccessCode();
await deps.store.setAccessCodeHash(
input.eventId,
created.id,
await hashAccessCode(code),
);
if (input.loginEnabled === false) {
await deps.store.setLoginEnabled(input.eventId, created.id, false);
}

const mail = buildExhibitorPasswordEmail({
exhibitorName: name,
eventName: input.eventName,
eventId: input.eventId,
code,
kind: input.kind,
});
let mailSent = false;
if (input.sendPasswordEmail !== false) {
try {
const result = await deps.sendMail({
to: email,
subject: mail.subject,
html: mail.html,
});
mailSent = result.success;
if (!result.success) {
console.error('[exhibitor-access] password email failed:', result.error);
}
} catch (error) {
console.error('[exhibitor-access] password email error:', error);
}
}
return { exhibitorId: created.id, email, mailSent, accessCode: code };
}

/**
* 出店者を登録し、イベント専用パスワードを発行してメールで送る
* （管理画面の登録はこちら）。
* - メール形式が不正なら 400。同一イベント内で同じメールが既にあれば 400。
* - コード自体は戻り値に含めない（メールでのみ出店者に渡る）。
* - メール送信の失敗は登録の失敗にしない（主催者は再発行で送り直せる）。
*/
export async function registerExhibitor(
input: {
eventId: string;
name: string;
email: string;
lang?: Locale;
kind?: ExhibitorKind;
eventName?: string | null;
imageUrl?: string | null;
},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<RegisterExhibitorResult> {
const result = await registerExhibitorCore(input, deps);
return {
exhibitorId: result.exhibitorId,
email: result.email,
mailSent: result.mailSent,
};
}

/**
* AI編集経由の出店者登録。実体は registerExhibitor と同じで、発行した
* パスワードの平文も返す点だけが違う。
* - 呼び出しは主催者本人の AI編集キーで認可された経路
* （/api/ai/v1/...）からのみに限る。主催者は自分の AI から平文を
* 受け取り、出店者へ正確に伝える（接続ガイドにも明記している）。
* - 平文はこの戻り値でしか分からない（保存はハッシュのみ）。
* メールでも従来どおり出店者へ送られる。
*/
export async function registerExhibitorWithAccessCode(
input: {
eventId: string;
name: string;
email: string;
lang?: Locale;
kind?: ExhibitorKind;
eventName?: string | null;
imageUrl?: string | null;
loginEnabled?: boolean;
sendPasswordEmail?: boolean;
},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<RegisterExhibitorWithAccessCodeResult> {
return registerExhibitorCore(input, deps);
}

// ─── ログイン照合 ───

export interface AuthenticatedExhibitor {
exhibitorId: string;
name: string;
email: string;
}

/**
* メール＋コードの照合。成功時のみ出店者を返す。
* 存在しないメールでもダミーハッシュで照合して時間を均し、
* 「登録されているか」を応答時間から推測されないようにする。
*/
export async function authenticateExhibitor(
input: { eventId: string; email: string; code: string},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<AuthenticatedExhibitor | null> {
const email = normalizeExhibitorEmail(input.email);
const exhibitor = await deps.store.findByEmail(input.eventId, email);
const stored = exhibitor?.accessCodeHash?? DUMMY_ACCESS_CODE_HASH;
const ok = await verifyAccessCode(normalizeAccessCode(input.code), stored);
if (!exhibitor ||!exhibitor.accessCodeHash ||!ok) return null;
// 広告主応募の支払い待ち（loginEnabled: false）は、パスワードが
// 合っていてもログインできない。支払い完了で有効化される。
if (!exhibitor.loginEnabled) return null;
return { exhibitorId: exhibitor.id, name: exhibitor.name, email};
}

// ─── 再発行 ───

export interface ReissueExhibitorPasswordResult {
email: string;
mailSent: boolean;
}

/**
* パスワード再発行（主催者操作）。新コードに差し替え、登録メールへ送る。
* 旧コードはハッシュを上書きした時点で失効する。
* メール未登録の旧出店者（Auth 時代のドキュメント）は、email を渡せば
* その場で設定して発行できる。
*/
export async function reissueExhibitorPassword(
input: {
eventId: string;
exhibitorId: string;
email?: string | null;
eventName?: string | null;
},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<ReissueExhibitorPasswordResult> {
const exhibitor = await deps.store.getById(input.eventId, input.exhibitorId);
if (!exhibitor) throw new ExhibitorAccessError('出店者が見つかりません', 404);

let email = exhibitor.email;
const requested = input.email?.trim();
if (requested) {
const normalized = normalizeExhibitorEmail(requested);
if (!isValidExhibitorEmail(normalized)) {
throw new ExhibitorAccessError(
'メールアドレスの形式が正しくありません',
400,
);
}
if (normalized!== email) {
const duplicate = await deps.store.findByEmail(input.eventId, normalized);
if (duplicate && duplicate.id!== exhibitor.id) {
throw new ExhibitorAccessError(
'そのメールアドレスはこのイベントで既に登録されています',
400,
);
}
await deps.store.setEmail(input.eventId, exhibitor.id, normalized);
email = normalized;
}
}
if (!email) {
throw new ExhibitorAccessError(
'メールアドレスが登録されていないため、パスワードを再発行できません',
400,
);
}

const code = generateAccessCode();
await deps.store.setAccessCodeHash(
input.eventId,
exhibitor.id,
await hashAccessCode(code),
);
const mail = buildExhibitorPasswordReissueEmail({
exhibitorName: exhibitor.name,
eventName: input.eventName,
eventId: input.eventId,
code,
kind: exhibitor.kind,
});
let mailSent = false;
try {
const result = await deps.sendMail({
to: email,
subject: mail.subject,
html: mail.html,
});
mailSent = result.success;
if (!result.success) {
console.error('[exhibitor-access] reissue email failed:', result.error);
}
} catch (error) {
console.error('[exhibitor-access] reissue email error:', error);
}
return { email, mailSent};
}

/**
* パスワード再発行（出店者の自己申請）。登録メールへ新コードを送る。
* メールが登録されているかどうかを外部に漏らさないため、存在しない場合も
* 例外なく正常に終わる（呼び出し側は常に汎用の完了文を返す）。
*/
export async function requestExhibitorPasswordReset(
input: { eventId: string; email: string; eventName?: string | null},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<void> {
const email = normalizeExhibitorEmail(input.email);
if (!isValidExhibitorEmail(email)) return;
const exhibitor = await deps.store.findByEmail(input.eventId, email);
if (!exhibitor) return;
await reissueExhibitorPassword(
{ eventId: input.eventId, exhibitorId: exhibitor.id, eventName: input.eventName},
deps,
);
}

// ─── 編集（主催者） ───

/**
* 出店者の登録情報を主催者が直す（名前・メールアドレス・種類・写真URL）。
* 間違えて登録した出店者を直すためのもの（2026-12-05 の E2E で必要になった）。
* - 名前が空なら 400、メール形式が不正なら 400（登録と同じ検証）。
* - メールを変える場合、同じイベント内の別の出店者が使っているメールなら 409。
* - 写真URL（imageUrl）は、渡されたときだけ書き換える（null は写真なし）。
* 検証・正規化は呼び出し側（API）が normalizeExhibitorImageUrl で済ませる。
* - パスワード（accessCode のハッシュ）には触らない。メールを変えると
* ログイン ID が新しいメールになるが、パスワードはそのまま使える。
*/
export async function updateExhibitorByOrganizer(
input: {
eventId: string;
exhibitorId: string;
name: string;
email: string;
kind: ExhibitorKind;
imageUrl?: string | null;
},
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<{ exhibitorId: string; email: string }> {
const exhibitor = await deps.store.getById(input.eventId, input.exhibitorId);
if (!exhibitor) throw new ExhibitorAccessError('出店者が見つかりません', 404);

const name = input.name.trim();
if (!name) throw new ExhibitorAccessError('出店者名が必要です', 400);
const rawEmail = input.email.trim();
if (!rawEmail) throw new ExhibitorAccessError('メールアドレスが必要です', 400);
const email = normalizeExhibitorEmail(rawEmail);
if (!isValidExhibitorEmail(email)) {
throw new ExhibitorAccessError('メールアドレスの形式が正しくありません', 400);
}
if (email!== exhibitor.email) {
const duplicate = await deps.store.findByEmail(input.eventId, email);
if (duplicate && duplicate.id!== exhibitor.id) {
throw new ExhibitorAccessError(
'そのメールアドレスはこのイベントで既に登録されています',
409,
);
}
}

await deps.store.updateExhibitor(input.eventId, exhibitor.id, {
name,
email,
kind: input.kind,
imageUrl: input.imageUrl,
});
return { exhibitorId: exhibitor.id, email};
}

// ─── 削除（主催者） ───

/**
* 削除ガード用の履歴チェック（テストで差し替え可能にする）。
* どれか1つでも履歴があれば、その出店者は台帳の一部なので消さない。
*/
export interface ExhibitorHistoryChecks {
countCoupons(eventId: string, exhibitorId: string): Promise<number>;
hasBillingRecords(eventId: string, exhibitorId: string): Promise<boolean>;
hasAdRecords(eventId: string, exhibitorId: string): Promise<boolean>;
}

const defaultHistoryChecks: ExhibitorHistoryChecks = {
async countCoupons(eventId, exhibitorId) {
const coupons = await listCoupons(eventId);
return coupons.filter((coupon) => coupon.exhibitorId === exhibitorId).length;
},
async hasBillingRecords(eventId, exhibitorId) {
// 店舗課金の契約ドキュメント（shopBillings/{exhibitorId}）か、入金記録
// （billingPayments）のどちらかがあれば履歴あり。
const billing = await getShopBilling(db, eventId, exhibitorId);
if (billing) return true;
const snap = await db
.collection('events')
.doc(eventId)
.collection(BILLING_PAYMENTS_COLLECTION)
.where('exhibitorId', '==', exhibitorId)
.limit(1)
.get();
return!snap.empty;
},
async hasAdRecords(eventId, exhibitorId) {
// 広告の内容は出店者ドキュメントの ad 項目（掲載中・申請中）、枠の状態は
// adPlacements/{exhibitorId}。どちらかがあれば履歴あり。
const ad = await getShopAd(eventId, exhibitorId);
if (ad.live || ad.pending) return true;
const placement = await getAdPlacement(eventId, exhibitorId);
return placement!== null;
},
};

/**
* 出店者の削除（主催者）。間違えて登録しただけの出店者を消すためのもの。
* - クーポン・店舗課金・広告のどれか1つでも履歴があれば 409 で理由を返して
* 断る（履歴は台帳なので消さない。クーポンや課金・広告のドキュメント自体も
* ここでは一切消さない）。
* - 履歴が無ければ出店者ドキュメントを消す。チャットの有効化フラグ
* （chatActive）は出店者ドキュメントの項目なので一緒に消える（独立した
* 設定ドキュメントは無い。lib/event-chat-store.ts 参照）。
*/
export async function deleteExhibitorByOrganizer(
input: { eventId: string; exhibitorId: string },
deps: ExhibitorAccessDeps = defaultDeps,
checks: ExhibitorHistoryChecks = defaultHistoryChecks,
): Promise<void> {
const exhibitor = await deps.store.getById(input.eventId, input.exhibitorId);
if (!exhibitor) throw new ExhibitorAccessError('出店者が見つかりません', 404);

const couponCount = await checks.countCoupons(input.eventId, exhibitor.id);
if (couponCount > 0) {
throw new ExhibitorAccessError(
`この出店者にはクーポンが${couponCount}件登録されているため削除できません`,
409,
);
}
if (await checks.hasBillingRecords(input.eventId, exhibitor.id)) {
throw new ExhibitorAccessError(
'この出店者には店舗課金の記録があるため削除できません',
409,
);
}
if (await checks.hasAdRecords(input.eventId, exhibitor.id)) {
throw new ExhibitorAccessError(
'この出店者には広告の記録があるため削除できません',
409,
);
}

await deps.store.removeExhibitor(input.eventId, exhibitor.id);
}


/**
* ログイン可否を切り替える（広告主応募の支払い完了で有効化する）。
*/
export async function setExhibitorLoginEnabled(
input: { eventId: string; exhibitorId: string; enabled: boolean },
deps: ExhibitorAccessDeps = defaultDeps,
): Promise<void> {
await deps.store.setLoginEnabled(input.eventId, input.exhibitorId, input.enabled);
}
