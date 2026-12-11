// app/api/events/[eventId]/exhibitor-coupons/route.test.ts
// 出店者画面用クーポン API:
// - GET は自社クーポンに加えて、イベントのクーポン設定と自分の
//   クーポン課金対象かどうかを返す
// - POST（自社クーポンの作成）は投稿方式に従う:
//   そのまま公開は即公開、認証オンは認証待ち、課金は対象のお店だけ・
//   認証待ち、全体オフは作成できない
// - 作成はイベント全体の上限チェック（createCoupon 側）をそのまま通す
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRequestAuth: vi.fn(),
  getEvent: vi.fn(),
  getExhibitor: vi.fn(),
  listCoupons: vi.fn(),
  countClaimsByExhibitor: vi.fn(),
  createCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  getRequestAuth: mocks.getRequestAuth,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    getExhibitor: mocks.getExhibitor,
    listCoupons: mocks.listCoupons,
    countClaimsByExhibitor: mocks.countClaimsByExhibitor,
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

function eventWithSettings(couponSettings: unknown) {
  return {
    id: EVENT_ID,
    defaultLocale: 'ja',
    couponSettings,
  };
}

function getRequest() {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/exhibitor-coupons`,
  );
}

function postRequest(body: unknown) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/exhibitor-coupons`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

const params = () => ({ params: Promise.resolve({ eventId: EVENT_ID }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRequestAuth.mockResolvedValue({
    exhibitor: { eventId: EVENT_ID, exhibitorId: EXHIBITOR.id },
  });
  mocks.getExhibitor.mockResolvedValue(EXHIBITOR);
  mocks.listCoupons.mockResolvedValue([]);
  mocks.countClaimsByExhibitor.mockResolvedValue(new Map());
  mocks.getEvent.mockResolvedValue(
    eventWithSettings({ enabled: true, mode: 'immediate' }),
  );
  mocks.createCoupon.mockImplementation(
    async (_eventId: string, input: Record<string, unknown>) => ({
      id: 'coupon-new',
      exhibitorId: EXHIBITOR.id,
      exhibitorName: EXHIBITOR.name,
      title: input.title,
      description: '',
      titleI18n: {},
      descriptionI18n: {},
      keywords: [],
      active: true,
      imageUrl: null,
      pendingApproval: input.pendingApproval === true,
    }),
  );
});

describe('GET /api/events/[eventId]/exhibitor-coupons', () => {
  it('クーポン設定と自分のクーポン課金対象かどうかを一緒に返す', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSettings({ enabled: true, mode: 'paid' }),
    );
    mocks.getExhibitor.mockResolvedValue({ ...EXHIBITOR, couponPaid: true });
    const response = await GET(getRequest(), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.couponSettings).toEqual({ enabled: true, mode: 'paid' });
    expect(body.couponPaid).toBe(true);
  });

  it('未認証は 401', async () => {
    mocks.getRequestAuth.mockResolvedValue(null);
    const response = await GET(getRequest(), params());
    expect(response.status).toBe(401);
  });
});

describe('POST /api/events/[eventId]/exhibitor-coupons（お店のクーポン作成）', () => {
  it('そのまま公開（immediate）は即公開で作る', async () => {
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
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
  });

  it('認証オン（approval）は認証待ちで作る', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSettings({ enabled: true, mode: 'approval' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
    const body = await response.json();
    expect(body.coupon.pendingApproval).toBe(true);
  });

  it('課金（paid）は入金済みのお店が作れて、認証待ちになる', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSettings({ enabled: true, mode: 'paid' }),
    );
    mocks.getExhibitor.mockResolvedValue({ ...EXHIBITOR, couponPaid: true });
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
  });

  it('課金（paid）で未入金のお店も作れて、認証待ちになる', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSettings({ enabled: true, mode: 'paid' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
    expect(response.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ pendingApproval: true }),
    );
  });

  it('全体オフは 403 で作れない', async () => {
    mocks.getEvent.mockResolvedValue(
      eventWithSettings({ enabled: false, mode: 'immediate' }),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
    expect(response.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('上限到達は createCoupon のエラーをそのまま返す', async () => {
    mocks.createCoupon.mockRejectedValue(
      new Error('クーポンはイベント全体で最大100件までです'),
    );
    const response = await POST(postRequest({ title: 'りんご飴' }), params());
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('最大100件');
  });

  it('タイトルが無ければ 400', async () => {
    const response = await POST(postRequest({ title: '  ' }), params());
    expect(response.status).toBe(400);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });
});
