// lib/event-ads.test.ts
// 広告の純粋ロジック: 内容の検証、申請→承認／却下の状態遷移
// （掲載版は承認まで変わらない。クーポンも同じ）、掲載可否
// （無料／有料）と公開選定、広告設定の読み書き正規化。
import { describe, expect, it } from 'vitest';
import {
  adStatusOf,
  approveAdTransition,
  effectiveAdsEnabled,
  emptyShopAd,
  isAdEligible,
  parseShopAd,
  rejectAdTransition,
  selectPublicAds,
  submitAdTransition,
  validateAdContentInput,
  type PublicAdCandidate,
  type ShopAd,
  type ShopAdContent,
} from './event-ads';
import {
  isValidAdsPrice,
  isValidAdsSlots,
  normalizeAdsPrice,
  normalizeAdsSlots,
  parseAdsEnabled,
  parseAdsPrice,
  parseAdsSlots,
} from './event';
import { parseExhibitorKind } from './event-coupon';

const CONTENT_A: ShopAdContent = {
  imageUrl: 'https://example.com/a.jpg',
  title: '広告A',
  text: '本文A',
  linkUrl: 'https://example.com/a',
  coupon: { title: 'クーポンA', description: '説明A' },
};
const CONTENT_B: ShopAdContent = {
  imageUrl: null,
  title: '広告B',
  text: '',
  linkUrl: null,
  coupon: null,
};
const T1 = '2026-12-20T01:00:00.000Z';
const T2 = '2026-12-20T02:00:00.000Z';
const T3 = '2026-12-20T03:00:00.000Z';

describe('validateAdContentInput', () => {
  it('最小の入力（タイトルだけ）を通し、前後空白を落とす', () => {
    const result = validateAdContentInput({ title: '  初詣セール  ' });
    expect(result).toEqual({
      ok: true,
      value: {
        imageUrl: null,
        title: '初詣セール',
        text: '',
        linkUrl: null,
        coupon: null,
      },
    });
  });

  it('タイトルが空・未指定ならエラー', () => {
    expect(validateAdContentInput({ title: '  ' }).ok).toBe(false);
    expect(validateAdContentInput({}).ok).toBe(false);
    expect(validateAdContentInput(null).ok).toBe(false);
    expect(validateAdContentInput('x').ok).toBe(false);
  });

  it('タイトル41文字・本文201文字はエラー、ちょうど上限は通る', () => {
    expect(validateAdContentInput({ title: 'あ'.repeat(41) }).ok).toBe(false);
    expect(validateAdContentInput({ title: 'あ'.repeat(40) }).ok).toBe(true);
    expect(
      validateAdContentInput({ title: 't', text: 'あ'.repeat(201) }).ok,
    ).toBe(false);
    expect(
      validateAdContentInput({ title: 't', text: 'あ'.repeat(200) }).ok,
    ).toBe(true);
  });

  it('リンク・画像は https のみ（http はエラー）', () => {
    expect(
      validateAdContentInput({ title: 't', linkUrl: 'http://example.com' }).ok,
    ).toBe(false);
    expect(
      validateAdContentInput({ title: 't', linkUrl: 'https://example.com' }).ok,
    ).toBe(true);
    expect(
      validateAdContentInput({ title: 't', imageUrl: 'http://example.com/x.jpg' })
        .ok,
    ).toBe(false);
  });

  it('クーポンは任意。付ける場合はタイトル必須で上限がある', () => {
    const withCoupon = validateAdContentInput({
      title: '広告',
      coupon: { title: '  甘酒1杯無料  ', description: ' 先着100名 ' },
    });
    expect(withCoupon).toEqual({
      ok: true,
      value: {
        imageUrl: null,
        title: '広告',
        text: '',
        linkUrl: null,
        coupon: { title: '甘酒1杯無料', description: '先着100名' },
      },
    });
    expect(
      validateAdContentInput({ title: '広告', coupon: { title: ' ' } }).ok,
    ).toBe(false);
    expect(
      validateAdContentInput({
        title: '広告',
        coupon: { title: 'あ'.repeat(61) },
      }).ok,
    ).toBe(false);
    expect(
      validateAdContentInput({
        title: '広告',
        coupon: { title: 'ok', description: 'あ'.repeat(501) },
      }).ok,
    ).toBe(false);
    expect(
      validateAdContentInput({ title: '広告', coupon: null }).ok,
    ).toBe(true);
  });
});

describe('広告の状態遷移（申請→承認／却下）', () => {
  it('保存すると申請版になり、掲載版は変わらない（クーポンも同じ）', () => {
    const live: ShopAd = {
      ...emptyShopAd(),
      live: CONTENT_A,
      approvedAt: T1,
      couponId: 'coupon-1',
    };
    const next = submitAdTransition(live, CONTENT_B, T2);
    expect(next.live).toEqual(CONTENT_A);
    expect(next.pending).toEqual(CONTENT_B);
    expect(next.pendingSubmittedAt).toBe(T2);
    expect(next.couponId).toBe('coupon-1');
    expect(adStatusOf(next)).toBe('pending');
  });

  it('承認すると申請版が掲載版に繰り上がる', () => {
    const current: ShopAd = {
      ...emptyShopAd(),
      live: CONTENT_A,
      pending: CONTENT_B,
      pendingSubmittedAt: T2,
      approvedAt: T1,
    };
    const next = approveAdTransition(current, T3);
    expect(next).not.toBeNull();
    expect(next!.live).toEqual(CONTENT_B);
    expect(next!.pending).toBeNull();
    expect(next!.pendingSubmittedAt).toBeNull();
    expect(next!.approvedAt).toBe(T3);
  });

  it('申請版が無ければ承認は null（掲載は変わらない）', () => {
    const current: ShopAd = { ...emptyShopAd(), live: CONTENT_A, approvedAt: T1 };
    expect(approveAdTransition(current, T2)).toBeNull();
  });

  it('却下すると申請版は破棄され、掲載版は残り、却下日時が付く', () => {
    const current: ShopAd = {
      ...emptyShopAd(),
      live: CONTENT_A,
      pending: CONTENT_B,
      pendingSubmittedAt: T2,
      approvedAt: T1,
    };
    const next = rejectAdTransition(current, T3);
    expect(next).not.toBeNull();
    expect(next!.live).toEqual(CONTENT_A);
    expect(next!.pending).toBeNull();
    expect(next!.lastRejectedAt).toBe(T3);
  });

  it('申請版が無ければ却下は null', () => {
    expect(rejectAdTransition(emptyShopAd(), T1)).toBeNull();
  });

  it('parseShopAd は保存値を防御的に読み、壊れた内容は落とす', () => {
    const parsed = parseShopAd({
      live: { title: 'ok', coupon: { title: 'c' } },
      pending: { title: '' },
      pendingSubmittedAt: T1,
      approvedAt: T2,
      couponId: 'coupon-9',
    });
    expect(parsed.live?.title).toBe('ok');
    expect(parsed.live?.coupon).toEqual({ title: 'c', description: '' });
    expect(parsed.pending).toBeNull();
    expect(parsed.couponId).toBe('coupon-9');
    expect(parseShopAd(undefined)).toEqual(emptyShopAd());
    expect(parseShopAd('x')).toEqual(emptyShopAd());
  });
});

describe('isAdEligible（掲載可否）', () => {
  it('広告が無効、または料金未設定なら出さない', () => {
    expect(
      isAdEligible({ adsEnabled: false, adsPrice: 0, paymentStatus: 'active' }),
    ).toBe(false);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: null, paymentStatus: 'active' }),
    ).toBe(false);
  });

  it('料金 0（無料）の間は課金を見ずに掲載できる', () => {
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 0, paymentStatus: null }),
    ).toBe(true);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 0, paymentStatus: 'unpaid' }),
    ).toBe(true);
  });

  it('有料の間は入金確認済み（active / past_due）のものだけ', () => {
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 5000, paymentStatus: 'active' }),
    ).toBe(true);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 5000, paymentStatus: 'past_due' }),
    ).toBe(true);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 5000, paymentStatus: 'unpaid' }),
    ).toBe(false);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 5000, paymentStatus: 'canceled' }),
    ).toBe(false);
    expect(
      isAdEligible({ adsEnabled: true, adsPrice: 5000, paymentStatus: null }),
    ).toBe(false);
  });
});

describe('selectPublicAds（公開一覧の選定）', () => {
  const candidate = (
    overrides: Partial<PublicAdCandidate>,
  ): PublicAdCandidate => ({
    exhibitorId: 'ex-1',
    advertiserName: '広告主1',
    kind: 'advertiser',
    ad: { ...emptyShopAd(), live: CONTENT_A, approvedAt: T1, couponId: 'coupon-1' },
    company: { overview: '', address: null, url: null, email: null, phone: null },
    introSections: [],
    pageStyle: 'basic',
    lpPage: null,
    listed: true,
    paymentStatus: 'active',
    couponActive: true,
    ...overrides,
  });
  const event = { adsEnabled: true, adsPrice: 5000, adsSlots: 5 };

  it('広告が無効なら空', () => {
    expect(selectPublicAds([candidate({})], { ...event, adsEnabled: false })).toEqual([]);
  });

  it('承認が早い順に並び、枠数で切る', () => {
    const late = candidate({
      exhibitorId: 'ex-late',
      ad: { ...emptyShopAd(), live: CONTENT_B, approvedAt: T3 },
    });
    const early = candidate({
      exhibitorId: 'ex-early',
      ad: { ...emptyShopAd(), live: CONTENT_B, approvedAt: T1 },
    });
    const mid = candidate({
      exhibitorId: 'ex-mid',
      ad: { ...emptyShopAd(), live: CONTENT_B, approvedAt: T2 },
    });
    const result = selectPublicAds([late, early, mid], { ...event, adsSlots: 2 });
    expect(result.map((ad) => ad.exhibitorId)).toEqual(['ex-early', 'ex-mid']);
  });

  it('掲載版が無い・非公開の出店者・有料で未入金のものは出ない', () => {
    expect(
      selectPublicAds(
        [candidate({ ad: { ...emptyShopAd(), pending: CONTENT_A } })],
        event,
      ),
    ).toEqual([]);
    expect(selectPublicAds([candidate({ listed: false })], event)).toEqual([]);
    expect(
      selectPublicAds([candidate({ paymentStatus: 'unpaid' })], event),
    ).toEqual([]);
    expect(
      selectPublicAds([candidate({ paymentStatus: null })], event),
    ).toEqual([]);
  });

  it('料金 0 の間は未入金でも出る（承認だけでよい）', () => {
    const result = selectPublicAds([candidate({ paymentStatus: null })], {
      ...event,
      adsPrice: 0,
    });
    expect(result).toHaveLength(1);
  });

  it('クーポンは実体が有効な間だけ付く（承認前の編集は公開に影響しない）', () => {
    const withCoupon = selectPublicAds([candidate({})], event);
    expect(withCoupon[0].coupon).toEqual({
      id: 'coupon-1',
      title: 'クーポンA',
      description: '説明A',
    });
    const inactive = selectPublicAds([candidate({ couponActive: false })], event);
    expect(inactive[0].coupon).toBeNull();
    // 申請版でクーポンを消しても、掲載版のクーポンはそのまま出る
    const edited = selectPublicAds(
      [
        candidate({
          ad: {
            ...emptyShopAd(),
            live: CONTENT_A,
            pending: CONTENT_B,
            approvedAt: T1,
            couponId: 'coupon-1',
          },
        }),
      ],
      event,
    );
    expect(edited[0].coupon?.title).toBe('クーポンA');
    expect(edited[0].title).toBe('広告A');
  });

  it('クーポンなしの広告も正式に掲載される（広告はクーポンと独立）', () => {
    // 広告主はお店とは限らず、クーポンを出せない広告主もいる。
    // 掲載・広告主ページはクーポンの有無に依存しない。
    const result = selectPublicAds(
      [
        candidate({
          ad: {
            ...emptyShopAd(),
            live: CONTENT_B, // coupon: null
            approvedAt: T1,
            couponId: null,
          },
          couponActive: false,
        }),
      ],
      event,
    );
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('広告B');
    expect(result[0].coupon).toBeNull();
  });

  it('会社情報と紹介セクションが公開ペイロードに載る', () => {
    const company = {
      overview: '明治創業の酒造会社です',
      address: '埼玉県飯能市1-2-3',
      url: 'https://example.com',
      email: 'info@example.com',
      phone: '042-000-0000',
    };
    const introSections = [
      { imageUrl: 'https://example.com/1.jpg', text: '蔵の紹介' },
      { imageUrl: null, text: '二段目' },
      { imageUrl: null, text: '三段目' },
    ];
    const result = selectPublicAds(
      [candidate({ company, introSections })],
      event,
    );
    expect(result).toHaveLength(1);
    expect(result[0].company).toEqual(company);
    expect(result[0].introSections).toEqual(introSections);
  });
});

describe('effectiveAdsEnabled（広告オプションのゲート判定）', () => {
  it('イベント側オン × 契約側オプションオンのときだけ有効', () => {
    expect(
      effectiveAdsEnabled({ adsEnabled: true, adsOptionEnabled: true }),
    ).toBe(true);
    expect(
      effectiveAdsEnabled({ adsEnabled: true, adsOptionEnabled: false }),
    ).toBe(false);
    expect(
      effectiveAdsEnabled({ adsEnabled: false, adsOptionEnabled: true }),
    ).toBe(false);
    expect(
      effectiveAdsEnabled({ adsEnabled: false, adsOptionEnabled: false }),
    ).toBe(false);
  });
});

describe('広告設定の読み書き（lib/event.ts）', () => {
  it('parseAdsEnabled は true のみ有効', () => {
    expect(parseAdsEnabled(true)).toBe(true);
    expect(parseAdsEnabled(undefined)).toBe(false);
    expect(parseAdsEnabled('true')).toBe(false);
  });

  it('枠数は 1〜50 の整数だけ有効で、それ以外は既定値に倒す', () => {
    expect(isValidAdsSlots(1)).toBe(true);
    expect(isValidAdsSlots(50)).toBe(true);
    expect(isValidAdsSlots(0)).toBe(false);
    expect(isValidAdsSlots(51)).toBe(false);
    expect(isValidAdsSlots(2.5)).toBe(false);
    expect(parseAdsSlots(10)).toBe(10);
    expect(parseAdsSlots(undefined)).toBe(5);
    expect(parseAdsSlots('x')).toBe(5);
    expect(normalizeAdsSlots(undefined)).toBe(5);
    expect(() => normalizeAdsSlots(0)).toThrow();
  });

  it('料金は 0〜1,000,000 の整数。未設定は null、0（無料）はそのまま', () => {
    expect(isValidAdsPrice(0)).toBe(true);
    expect(isValidAdsPrice(1_000_000)).toBe(true);
    expect(isValidAdsPrice(-1)).toBe(false);
    expect(parseAdsPrice(0)).toBe(0);
    expect(parseAdsPrice(3000)).toBe(3000);
    expect(parseAdsPrice(undefined)).toBeNull();
    expect(normalizeAdsPrice(null)).toBeNull();
    expect(normalizeAdsPrice(0)).toBe(0);
    expect(() => normalizeAdsPrice(-100)).toThrow();
  });
});

describe('parseExhibitorKind', () => {
  it("'advertiser' だけが広告主で、それ以外は出店者に倒す", () => {
    expect(parseExhibitorKind('advertiser')).toBe('advertiser');
    expect(parseExhibitorKind('shop')).toBe('shop');
    expect(parseExhibitorKind(undefined)).toBe('shop');
    expect(parseExhibitorKind('x')).toBe('shop');
  });
});

describe('selectPublicAds（広告主ページの形）', () => {
  it('pageStyle と lpPage が公開広告にそのまま出る', () => {
    const lpPage = {
      catchCopy: '参拝の帰り道に',
      shop: null,
      advertiser: {
        benefits: [{ title: '源泉かけ流し', body: '', imageUrl: null, dataTags: ['泉温42℃'] }],
        plans: [
          { name: '日帰り入浴', description: '', price: 1000, priceBefore: null, unit: '1名', recommended: true },
        ],
        access: { transport: 'バス10分', busTimes: '', hours: '' },
        cta: { heading: '', body: '', buttonLabel: '予約する', buttonUrl: 'https://example.com' },
      },
    };
    const ads = selectPublicAds(
      [
        {
          exhibitorId: 'ex-lp',
          advertiserName: 'LP風の広告主',
          kind: 'advertiser',
          ad: { ...emptyShopAd(), live: CONTENT_A, approvedAt: T1 },
          company: { overview: '', address: null, url: null, email: null, phone: null },
          introSections: [],
          pageStyle: 'lp',
          lpPage,
          listed: true,
          paymentStatus: 'active',
          couponActive: false,
        },
      ],
      { adsEnabled: true, adsPrice: 5000, adsSlots: 5 },
    );
    expect(ads).toHaveLength(1);
    expect(ads[0].pageStyle).toBe('lp');
    expect(ads[0].lpPage).toEqual(lpPage);
  });
});
