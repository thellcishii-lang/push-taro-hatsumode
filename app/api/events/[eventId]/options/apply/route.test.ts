// app/api/events/[eventId]/options/apply/route.test.ts
// オプション申込APIが本家の初詣オプション購入と同じ流れになることを守る:
//   本人確認 → 契約中は400 → 決済リンク未設定は503（記録もメールも無し）
//   → インテント作成 → 識別クエリ付き決済URL → 申込受付メール（申込者本人宛）
// メール送信が失敗しても申込自体は成功で返す（ベストエフォート）。
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  createOptionApplicationIntent: vi.fn(),
  sendBillingOptionApplicationEmail: vi.fn(),
  sendAdsOptionApplicationEmail: vi.fn(),
  sendOptionApplicationOperatorEmail: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));
vi.mock('@/lib/option-apply', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/option-apply')>();
  return {
    ...actual,
    createOptionApplicationIntent: mocks.createOptionApplicationIntent,
  };
});
vi.mock('@/lib/option-apply-emails', () => ({
  sendBillingOptionApplicationEmail: mocks.sendBillingOptionApplicationEmail,
  sendAdsOptionApplicationEmail: mocks.sendAdsOptionApplicationEmail,
  sendOptionApplicationOperatorEmail: mocks.sendOptionApplicationOperatorEmail,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const ENV_KEYS = [
  'HATSUMODE_BILLING_OPTION_PAYMENT_LINK',
  'HATSUMODE_ADS_OPTION_PAYMENT_LINK',
] as const;
let savedEnv: Record<string, string | undefined> = {};

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/options/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const ORGANIZER = {
  contractId: 'contract-1',
  email: 'owner@example.com',
  companyName: 'テスト神社',
  billingOptionEnabled: false,
  adsOptionEnabled: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID, ownerUid: 'owner-1', name: 'テスト神社' },
  });
  mocks.findOrganizerByOwnerUid.mockResolvedValue({ ...ORGANIZER });
  mocks.createOptionApplicationIntent.mockResolvedValue('intent-1');
  mocks.sendBillingOptionApplicationEmail.mockResolvedValue(true);
  mocks.sendAdsOptionApplicationEmail.mockResolvedValue(true);
  mocks.sendOptionApplicationOperatorEmail.mockResolvedValue(true);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('POST /api/events/[eventId]/options/apply', () => {
  it('本人確認で弾かれたらそのエラーを返し、何もしない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await POST(postRequest({ kind: 'billing' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(403);
    expect(mocks.createOptionApplicationIntent).not.toHaveBeenCalled();
    expect(mocks.sendBillingOptionApplicationEmail).not.toHaveBeenCalled();
    expect(mocks.sendOptionApplicationOperatorEmail).not.toHaveBeenCalled();
  });

  it('kind が不正なら 400', async () => {
    const response = await POST(postRequest({ kind: 'coupon' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.createOptionApplicationIntent).not.toHaveBeenCalled();
  });

  it('契約者レコードが無ければ 404', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
    const response = await POST(postRequest({ kind: 'billing' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(404);
    expect(mocks.createOptionApplicationIntent).not.toHaveBeenCalled();
  });

  it('契約中のオプションは 400 で、記録もメールも無い', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      ...ORGANIZER,
      billingOptionEnabled: true,
    });
    process.env.HATSUMODE_BILLING_OPTION_PAYMENT_LINK = 'https://square.link/billing';
    const response = await POST(postRequest({ kind: 'billing' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('課金オプションは既にご契約中です。');
    expect(mocks.createOptionApplicationIntent).not.toHaveBeenCalled();
    expect(mocks.sendBillingOptionApplicationEmail).not.toHaveBeenCalled();
  });

  it('決済リンク未設定なら 503 で、記録もメールも無い（受付準備中）', async () => {
    const response = await POST(postRequest({ kind: 'ads' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toContain('広告オプションの受付を準備中です');
    expect(mocks.createOptionApplicationIntent).not.toHaveBeenCalled();
    expect(mocks.sendAdsOptionApplicationEmail).not.toHaveBeenCalled();
  });

  it('集金: インテントを作成し、識別クエリ付き決済URLを返し、申込者本人へ申込受付メールを送る', async () => {
    process.env.HATSUMODE_BILLING_OPTION_PAYMENT_LINK = 'https://square.link/billing';
    const response = await POST(postRequest({ kind: 'billing' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    const expectedUrl =
      'https://square.link/billing?s=contract-1&hatsumodeBillingOption=intent-1';
    expect(body).toEqual({ success: true, intentId: 'intent-1', paymentUrl: expectedUrl });
    expect(mocks.createOptionApplicationIntent).toHaveBeenCalledWith({
      kind: 'billing',
      contractId: 'contract-1',
      eventId: EVENT_ID,
      email: 'owner@example.com',
    });
    expect(mocks.sendBillingOptionApplicationEmail).toHaveBeenCalledWith(
      'owner@example.com',
      {
        organizerName: 'テスト神社',
        priceExcl: 15800,
        amountCharged: 17380,
        paymentUrl: expectedUrl,
      },
    );
    expect(mocks.sendAdsOptionApplicationEmail).not.toHaveBeenCalled();
    // 運営宛ての申込通知も送る
    expect(mocks.sendOptionApplicationOperatorEmail).toHaveBeenCalledWith({
      kind: 'billing',
      eventName: 'テスト神社',
      eventId: EVENT_ID,
      contractId: 'contract-1',
      organizerName: 'テスト神社',
      organizerEmail: 'owner@example.com',
      amountCharged: 17380,
      intentId: 'intent-1',
    });
  });

  it('広告: インテントを作成し、adsOption クエリ付き決済URLと申込受付メールになる', async () => {
    process.env.HATSUMODE_ADS_OPTION_PAYMENT_LINK = 'https://square.link/ads';
    const response = await POST(postRequest({ kind: 'ads' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    const expectedUrl = 'https://square.link/ads?s=contract-1&adsOption=intent-1';
    expect(body.paymentUrl).toBe(expectedUrl);
    expect(mocks.createOptionApplicationIntent).toHaveBeenCalledWith({
      kind: 'ads',
      contractId: 'contract-1',
      eventId: EVENT_ID,
      email: 'owner@example.com',
    });
    expect(mocks.sendAdsOptionApplicationEmail).toHaveBeenCalledWith(
      'owner@example.com',
      expect.objectContaining({ paymentUrl: expectedUrl }),
    );
    expect(mocks.sendBillingOptionApplicationEmail).not.toHaveBeenCalled();
    expect(mocks.sendOptionApplicationOperatorEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'ads', intentId: 'intent-1' }),
    );
  });

  it('メール送信が失敗しても申込は成功で返す（ベストエフォート）', async () => {
    process.env.HATSUMODE_BILLING_OPTION_PAYMENT_LINK = 'https://square.link/billing';
    mocks.sendBillingOptionApplicationEmail.mockResolvedValue(false);
    const response = await POST(postRequest({ kind: 'billing' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
  });
});
