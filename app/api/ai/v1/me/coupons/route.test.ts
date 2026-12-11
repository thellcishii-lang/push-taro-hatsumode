// app/api/ai/v1/me/coupons/route.test.ts
// 出店者・広告主の自分専用キーのクーポン API（一覧・作成）:
// - GET は自分のクーポンだけ（認証待ちも含む）を、イベントの
//   クーポン設定・自分の課金対象かどうかと一緒に返す
// - POST（作成）は出店者画面と同じ投稿方式の判定
//   （evaluateShopCouponSubmission の実物）に従う: そのまま公開は
//   即公開、認証オンは認証待ち、課金は対象のお店だけ・認証待ち、
//   全体オフは作成できない
// - 上限チェックは createCoupon 側のエラーをそのまま返す
// - 画像はアップロード（POST /me/images）の返した URL を imageUrl に
//   設定する流れ
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  listCoupons: vi.fn(),
  createCoupon: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    listCoupons: mocks.listCoupons,
    createCoupon: mocks.createCoupon,
  };
});

import { GET, POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR = {
  id: 'exhibitor-1',
  kind: 'shop',
  name: 'test 屋台',
  description: '',
  chatComment: '',
  chatIconUrl: null,
  imageUrl: null,
  introSections: [],
  company: { overview: '', address: null, url: null, email: null, phone: null },
  email: 'shop@example.com',
  hasAccessCode: true,
  lang: 'ja',
  billingSuspended: false,
  couponPaid: false,
};

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coupon-1',
    exhibitorId: EXHIBITOR.id,
    exhibitorName: EXHIBITOR.name,
    title: 'りんご飴',
    description: '',
    titleI18n: {},
    descriptionI18n: {},
    keywords: [],
    active: true,
    imageUrl: null,
    pendingApproval: false,
    ...overrides,
  };
}

function guardWith(couponSettings: unknown, exhibitor = EXHIBITOR) {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: { id: EVENT_ID, couponSettings },
    exhibitor,
  };
}

function getRequest() {
  return new Request('http://localhost/api/ai/v1/me/coupons', {
    headers: { 'X-AI-Key': 'secret' },
  });
}

function postRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/coupons', {
    method: 'POST',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorAiKey.mockResolvedValue(
    guardWith({ enabled: true, mode: 'immediate' }),
  );
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.listCoupons.mockResolvedValue([]);
  mocks.createCoupon.mockImplementation(
    async (_eventId: string, input: Record<string, unknown>) => ({
      ...coupon(),
      id: 'coupon-new',
      title: input.title,
      imageUrl: (input.imageUrl as string | null | undefined) ?? null,
      pendingApproval: input.pendingApproval === true,
    }),
  );
});

describe('GET /api/ai/v1/me/coupons', () => {
  it('自分のクーポンだけ（認証待ちも含む）を返し、他社のものは出さない', async () => {
    mocks.listCoupons.mockResolvedValue([
      coupon(),
      coupon({ id: 'coupon-2', pendingApproval: true, title: '認証待ち' }),
      coupon({ id: 'coupon-3', exhibitorId: 'exhibitor-2', title: '他社' }),
    ]);
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coupons.map((c: { id: string }) => c.id)).toEqual([
      'coupon-1',
      'coupon-2',
    ]);
    expect(body.coupons[1].pendingApproval).toBe(true);
  });

  it('クーポン設定と自分のクーポン課金対象かどうかを一緒に返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith(
        { enabled: true, mode: 'paid' },
        { ...EXHIBITOR, couponPaid: true },
      ),
    );
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.couponSettings).toEqual({ enabled: true, mode: 'paid' });
    expect(body.couponPaid).toBe(true);
  });

  it('キーが不正ならガードの 401 をそのまま返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue({
      error: NextResponse.json(
        { error: 'キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    expect(mocks.listCoupons).not.toHaveBeenCalled();
  });
});

describe('POST /api/ai/v1/me/coupons（自分のクーポンの作成）', () => {
  it('そのまま公開（immediate）は即公開で作る', async () => {
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        exhibitorId: EXHIBITOR.id,
        title: 'りんご飴',
        pendingApproval: false,
      }),
    );
    const body = await response.json();
    expect(body.coupon.pendingApproval).toBe(false);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ keyId: 'exkey_1', action: 'create' }),
    );
  });

  it('認証オン（approval）は認証待ちで作る', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'approval' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
    const body = await response.json();
    expect(body.coupon.pendingApproval).toBe(true);
  });

  it('課金（paid）は入金済みのお店が作れて、認証待ちになる', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith(
        { enabled: true, mode: 'paid' },
        { ...EXHIBITOR, couponPaid: true },
      ),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
  });

  it('課金（paid）で未入金のお店も作れて、認証待ちになる', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: true, mode: 'paid' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
  });

  it('全体オフは 403 で作れない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(
      guardWith({ enabled: false, mode: 'immediate' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('上限到達は createCoupon のエラーをそのまま返す', async () => {
    mocks.createCoupon.mockRejectedValue(
      new Error('クーポンはイベント全体で最大100件までです'),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('最大100件');
  });

  it('タイトルが無ければ 400', async () => {
    const response = await POST(postRequest({ title: '  ' }));
    expect(response.status).toBe(400);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('アップロードで返った URL を imageUrl に設定して作れる', async () => {
    const uploadedUrl =
      'https://storage.googleapis.com/test-bucket/events/event-1/ai-uploads/abc.png';
    const response = await POST(
      postRequest({ title: 'りんご飴', imageUrl: uploadedUrl }),
    );
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ imageUrl: uploadedUrl }),
    );
    const body = await response.json();
    expect(body.coupon.imageUrl).toBe(uploadedUrl);
  });
});
