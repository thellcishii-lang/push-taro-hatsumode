// app/api/ai/v1/events/[eventId]/ads/route.test.ts
// AI編集の広告一覧 API:
// - 認証で弾かれたら一覧を取得しない
// - 正常時は管理画面と同じ一覧と広告設定・オプション状態を返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  listAdsForAdmin: vi.fn(),
  listAdvertisersForAdmin: vi.fn(),
  listAdsApplications: vi.fn(),
  isAdsOptionEnabledForEvent: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  listShopBillings: vi.fn(),
  listAdPlacements: vi.fn(),
  reconcileEventPayments: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-ads', () => ({
  listAdsForAdmin: mocks.listAdsForAdmin,
  listAdvertisersForAdmin: mocks.listAdvertisersForAdmin,
  isAdsOptionEnabledForEvent: mocks.isAdsOptionEnabledForEvent,
  listAdPlacements: mocks.listAdPlacements,
}));
vi.mock('@/lib/ads-applications', () => ({
  listAdsApplications: mocks.listAdsApplications,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));
vi.mock('@/lib/event-billing', () => ({
  listShopBillings: mocks.listShopBillings,
}));
vi.mock('@/lib/stripe-reconcile', () => ({
  reconcileEventPayments: mocks.reconcileEventPayments,
}));

import { GET } from './route';

const EVENT_ID = 'event-1';

const AD_ENTRY = {
  exhibitorId: 'exhibitor-1',
  shopName: '協賛社A',
  kind: 'advertiser',
  ad: {
    live: null,
    pending: {
      imageUrl: null,
      title: '協賛広告',
      text: '本文',
      linkUrl: null,
      coupon: null,
    },
    pendingSubmittedAt: '2026-12-20T00:00:00.000Z',
    approvedAt: null,
    lastRejectedAt: null,
    couponId: null,
  },
  placement: null,
  published: false,
};

function getRequest() {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/ads`, {
    method: 'GET',
    headers: { 'X-AI-Key': 'secret' },
  });
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      name: 'テスト神社 初詣',
      defaultLocale: 'ja',
      ownerUid: 'owner-1',
      adsEnabled: true,
      adsSlots: 3,
      adsPrice: 10000,
      adsApplicationEnabled: true,
    },
  });
  mocks.listAdsForAdmin.mockResolvedValue([AD_ENTRY]);
  mocks.listAdvertisersForAdmin.mockResolvedValue([]);
  mocks.listAdsApplications.mockResolvedValue([]);
  mocks.isAdsOptionEnabledForEvent.mockResolvedValue(true);
  mocks.findOrganizerByOwnerUid.mockResolvedValue({
    contractId: 'contract-1',
    ownerUid: 'owner-1',
    billingOptionEnabled: true,
  });
  mocks.listShopBillings.mockResolvedValue([]);
  mocks.listAdPlacements.mockResolvedValue(new Map());
  mocks.reconcileEventPayments.mockResolvedValue({ checked: 0, flipped: 0 });
});

describe('GET /api/ai/v1/events/[eventId]/ads', () => {
  it('認証で弾かれたらそのエラーを返し、一覧を取得しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(401);
    expect(mocks.listAdsForAdmin).not.toHaveBeenCalled();
  });

  it('広告の一覧と設定・オプション状態を返す', async () => {
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ads).toHaveLength(1);
    expect(body.ads[0].exhibitorId).toBe('exhibitor-1');
    expect(body.ads[0].ad.pending.title).toBe('協賛広告');
    expect(body.adsEnabled).toBe(true);
    expect(body.adsSlots).toBe(3);
    expect(body.adsPrice).toBe(10000);
    expect(body.adsOptionEnabled).toBe(true);
    expect(body.advertisers).toEqual([]);
    expect(body.applications).toEqual([]);
    expect(body.adsApplicationEnabled).toBe(true);
    expect(mocks.listAdsForAdmin).toHaveBeenCalledWith(EVENT_ID);
    // 管理画面と同じく一覧の前に Stripe 突き合わせが走る
    expect(mocks.reconcileEventPayments).toHaveBeenCalledWith(
      {},
      'contract-1',
      [],
      [],
    );
  });

  it('集金オプションが無効な契約では突き合わせをしない', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      contractId: 'contract-1',
      ownerUid: 'owner-1',
      billingOptionEnabled: false,
    });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(200);
    expect(mocks.reconcileEventPayments).not.toHaveBeenCalled();
    expect(mocks.listShopBillings).not.toHaveBeenCalled();
  });
});
