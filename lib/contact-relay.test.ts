// lib/contact-relay.test.ts
// お問い合わせ中継:
// - 入力検証（必須・形式・文字数上限）
// - 宛先解決（特商法メール優先 → アカウントメールへフォールバック）
// - レート制限超過は 429、宛先不明・送信失敗は 502
// - 送信時は Reply-To に訪問者のメールが入る
import { describe, expect, it, vi} from 'vitest';

vi.mock('./firebase-admin', () => ({ db: {}, authAdmin: { getUser: vi.fn()}}));
vi.mock('./mailer', () => ({ sendEmail: vi.fn()}));
vi.mock('./event-store', () => ({ getEvent: vi.fn()}));

import {
buildContactMail,
contactDestinationFromEvent,
relayContact,
validateContactRelayInput,
type ContactRelayDeps,
type ContactRelayInput,
} from './contact-relay';
import type { EventConfig} from './event';

function makeEvent(overrides: Record<string, unknown> = {}): EventConfig {
return {
id: 'event-1',
name: '森里神社 初詣',
ownerUid: 'owner-1',
siteSettings: {
legal: { termsText: null, privacyText: null, faqItems: null, tokusho: null},
},
...overrides,
} as unknown as EventConfig;
}

function eventWithTokushoEmail(email: string): EventConfig {
return makeEvent({
siteSettings: {
legal: {
termsText: null,
privacyText: null,
faqItems: null,
tokusho: {
businessName: '森里神社',
representativeName: '宮司',
address: '森里村1-1',
phone: '090-0000-0000',
email,
additionalNote: null,
},
},
},
});
}

const validBody = {
eventId: 'event-1',
visitorName: '山田',
replyTo: 'visitor@example.com',
subject: '駐車場について',
body: '駐車場はありますか？',
siteName: '森里神社 初詣特設サイト',
};

const validInput: ContactRelayInput = {
eventId: 'event-1',
visitorName: '山田',
replyTo: 'visitor@example.com',
subject: '駐車場について',
body: '駐車場はありますか？',
siteName: '森里神社 初詣特設サイト',
};

describe('validateContactRelayInput', () => {
it('正常な入力を通し、前後の空白を落とす', () => {
const result = validateContactRelayInput({...validBody, subject: ' 駐車場について '});
expect(result.ok).toBe(true);
if (result.ok) {
expect(result.input.subject).toBe('駐車場について');
expect(result.input.replyTo).toBe('visitor@example.com');
}
});

it('任意項目が無くても通る', () => {
const { visitorName, siteName,...required} = validBody;
void visitorName;
void siteName;
const result = validateContactRelayInput(required);
expect(result.ok).toBe(true);
if (result.ok) {
expect(result.input.visitorName).toBeNull();
expect(result.input.siteName).toBeNull();
}
});

it('オブジェクトでない入力を弾く', () => {
expect(validateContactRelayInput('x').ok).toBe(false);
expect(validateContactRelayInput(null).ok).toBe(false);
expect(validateContactRelayInput([1]).ok).toBe(false);
});

it('eventId が無い・空なら弾く', () => {
expect(validateContactRelayInput({...validBody, eventId: ''}).ok).toBe(false);
const { eventId,...rest} = validBody;
void eventId;
expect(validateContactRelayInput(rest).ok).toBe(false);
});

it('replyTo が無い・形式不正なら弾く', () => {
expect(validateContactRelayInput({...validBody, replyTo: ''}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, replyTo: 'not-an-email'}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, replyTo: 'a@b'}).ok).toBe(false);
});

it('subject が無い・上限超えなら弾く', () => {
expect(validateContactRelayInput({...validBody, subject: ' '}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, subject: 'あ'.repeat(101)}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, subject: 'あ'.repeat(100)}).ok).toBe(true);
});

it('body が無い・上限超えなら弾く', () => {
expect(validateContactRelayInput({...validBody, body: ''}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, body: 'あ'.repeat(5001)}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, body: 'あ'.repeat(5000)}).ok).toBe(true);
});

it('visitorName の上限超えを弾く', () => {
expect(validateContactRelayInput({...validBody, visitorName: 'あ'.repeat(51)}).ok).toBe(false);
expect(validateContactRelayInput({...validBody, visitorName: 'あ'.repeat(50)}).ok).toBe(true);
});
});

describe('contactDestinationFromEvent', () => {
it('特商法メールがあればそれを返す', () => {
expect(contactDestinationFromEvent(eventWithTokushoEmail('info@shrine.example'))).toBe(
'info@shrine.example',
);
});

it('特商法が未設定なら null', () => {
expect(contactDestinationFromEvent(makeEvent())).toBeNull();
});

it('特商法メールが形式不正なら null', () => {
expect(contactDestinationFromEvent(eventWithTokushoEmail(''))).toBeNull();
expect(contactDestinationFromEvent(eventWithTokushoEmail('xxx'))).toBeNull();
});
});

describe('buildContactMail', () => {
it('件名にサイト名と件名が入り、本文に返信先が入る', () => {
const mail = buildContactMail(validInput, '森里神社 初詣');
expect(mail.subject).toBe('森里神社 初詣特設サイト：駐車場について');
expect(mail.text).toContain('返信先: visitor@example.com');
expect(mail.text).toContain('駐車場はありますか？');
expect(mail.html).toContain('駐車場はありますか？');
});

it('siteName が無ければイベント名を使う', () => {
const mail = buildContactMail({...validInput, siteName: null}, '森里神社 初詣');
expect(mail.subject).toBe('森里神社 初詣：駐車場について');
});

it('HTML本文では訪問者入力をエスケープする', () => {
const mail = buildContactMail(
{...validInput, body: '<script>alert(1)</script>'},
'森里神社 初詣',
);
expect(mail.html).not.toContain('<script>');
expect(mail.html).toContain('&lt;script&gt;');
});
});

describe('relayContact', () => {
function deps(overrides: Partial<ContactRelayDeps> = {}): ContactRelayDeps {
return {
loadEvent: vi.fn().mockResolvedValue(makeEvent()),
resolveAccountEmail: vi.fn().mockResolvedValue('owner@example.com'),
sendMail: vi.fn().mockResolvedValue({ success: true}),
consumeRateLimit: vi.fn().mockResolvedValue(null),
...overrides,
};
}

it('イベントが無ければ 404 で送信しない', async () => {
const d = deps({ loadEvent: vi.fn().mockResolvedValue(null)});
const result = await relayContact(validInput, d);
expect(result).toMatchObject({ ok: false, status: 404});
expect(d.sendMail).not.toHaveBeenCalled();
});

it('特商法メールを優先し、アカウントメールは引かない', async () => {
const d = deps({
loadEvent: vi.fn().mockResolvedValue(eventWithTokushoEmail('info@shrine.example')),
});
const result = await relayContact(validInput, d);
expect(result).toEqual({ ok: true, status: 200});
expect(d.resolveAccountEmail).not.toHaveBeenCalled();
expect(d.sendMail).toHaveBeenCalledWith(
expect.objectContaining({ to: 'info@shrine.example', replyTo: 'visitor@example.com'}),
);
});

it('特商法メールが無ければアカウントメールへ送る', async () => {
const d = deps();
const result = await relayContact(validInput, d);
expect(result).toEqual({ ok: true, status: 200});
expect(d.resolveAccountEmail).toHaveBeenCalledWith('owner-1');
expect(d.sendMail).toHaveBeenCalledWith(
expect.objectContaining({ to: 'owner@example.com', replyTo: 'visitor@example.com'}),
);
});

it('宛先がどちらも無ければ 502 で送信しない', async () => {
const d = deps({ resolveAccountEmail: vi.fn().mockResolvedValue(null)});
const result = await relayContact(validInput, d);
expect(result).toMatchObject({ ok: false, status: 502});
expect(d.sendMail).not.toHaveBeenCalled();
});

it('レート制限超過なら 429 で送信しない', async () => {
const d = deps({ consumeRateLimit: vi.fn().mockResolvedValue(120)});
const result = await relayContact(validInput, d);
expect(result).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 120});
expect(d.sendMail).not.toHaveBeenCalled();
});

it('メール送信に失敗したら 502', async () => {
const d = deps({
sendMail: vi.fn().mockResolvedValue({ success: false, error: 'smtp down'}),
});
const result = await relayContact(validInput, d);
expect(result).toMatchObject({ ok: false, status: 502});
});
});
