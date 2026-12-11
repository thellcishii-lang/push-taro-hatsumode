// app/api/events/[eventId]/ads-applications/route.test.ts
// 広告主応募の受付API: 入力検証、レート制限、オフ時の404伝播、
// 一覧の所有者ガードを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  enforceRateLimit: vi.fn(),
  submitAdsApplication: vi.fn(),
  listAdsApplications: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock('@/lib/ads-applications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ads-applications')>();
  return {
    ...actual,
    submitAdsApplication: mocks.submitAdsApplication,
    listAdsApplications: mocks.listAdsApplications,
  };
});

const { GET, POST } = await import('./route');
const { AdsApplicationError } = await import('@/lib/ads-applications');

const BODY = {
  companyName: '飯能銘菓処さくらや',
  contactName: '桜井 花',
  email: 'ad@example.com',
};

function postRequest(body: unknown) {
  return new Request('http://localhost/api/events/event-1/ads-applications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function params() {
  return { params: Promise.resolve({ eventId: 'event-1' }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.submitAdsApplication.mockResolvedValue({
    applicationId: 'application-1',
    exhibitorId: 'exhibitor-1',
    paymentRequired: false,
    checkoutUrl: null,
  });
  mocks.listAdsApplications.mockResolvedValue([]);
  mocks.requireEventOwner.mockResolvedValue({ event: { id: 'event-1' } });
});

describe('POST /api/events/[eventId]/ads-applications', () => {
  it('妥当な申し込みは { ok: true } を返す', async () => {
    const res = await POST(postRequest(BODY), params());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mocks.submitAdsApplication).toHaveBeenCalledWith(
      'event-1',
      expect.objectContaining({ companyName: BODY.companyName }),
    );
  });

  it('必須項目が欠けたら 400 で受け付けない', async () => {
    const res = await POST(postRequest({ email: BODY.email }), params());
    expect(res.status).toBe(400);
    expect(mocks.submitAdsApplication).not.toHaveBeenCalled();
  });

  it('レート制限に当たったら 429', async () => {
    mocks.enforceRateLimit.mockResolvedValue(120);
    const res = await POST(postRequest(BODY), params());
    expect(res.status).toBe(429);
    expect(mocks.submitAdsApplication).not.toHaveBeenCalled();
  });

  it('応募フォームがオフなら 404', async () => {
    mocks.submitAdsApplication.mockRejectedValue(
      new AdsApplicationError('広告の申し込みは受け付けていません', 404),
    );
    const res = await POST(postRequest(BODY), params());
    expect(res.status).toBe(404);
  });
});

describe('GET /api/events/[eventId]/ads-applications', () => {
  it('所有者には申し込み一覧を返す', async () => {
    const res = await GET(
      new Request('http://localhost/api/events/event-1/ads-applications'),
      params(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ applications: [] });
  });
});
