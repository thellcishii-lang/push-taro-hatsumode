// lib/event-coupon.test.ts
import { describe, expect, it } from 'vitest';
import {
  EventClaim,
  EventCoupon,
  EventExhibitor,
  MAX_EXHIBITOR_CHAT_COMMENT_LENGTH,
  aiUploadStoragePath,
  appIconPhotoStoragePath,
  claimIdFor,
  couponPhotoStoragePath,
  evaluateRedemption,
  evaluateShopCouponSubmission,
  exhibitorPhotoStoragePath,
  filterCoupons,
  isCouponCapReached,
  memberIdForDevice,
  normalizeAdvertiserPageStyle,
  normalizeCouponImageUrl,
  normalizeExhibitorChatComment,
  normalizeExhibitorChatIconUrl,
  normalizeExhibitorImageUrl,
  normalizeExhibitorProfileInput,
  maxIntroSectionsForKind,
  mergeExhibitorCompanyInput,
  normalizeExhibitorCompanyInput,
  normalizeIntroSectionsInput,
  parseAdvertiserPageStyle,
  parseExhibitorCompany,
  parseIntroSections,
  tallyClaimsByCoupon,
  validateAiUploadPhoto,
  validateAppIconPhoto,
  validateCouponPhoto,
  validateExhibitorPhoto,
  visibleCatalogCoupons,
} from './event-coupon';

const couponA: EventCoupon = {
  id: 'coupon-a',
  exhibitorId: 'exhibitor-a',
  exhibitorName: '株式会社アルファ',
  title: 'ドリンク1杯無料',
  description: 'ブースで使える',
  titleI18n: {},
  descriptionI18n: {},
  keywords: ['飲み物', '無料'],
  active: true,
  imageUrl: null,
  pendingApproval: false,
};
const couponB: EventCoupon = {
  id: 'coupon-b',
  exhibitorId: 'exhibitor-b',
  exhibitorName: 'ベータ商会',
  title: 'ノベルティ進呈',
  description: '',
  titleI18n: {},
  descriptionI18n: {},
  keywords: ['グッズ'],
  active: true,
  imageUrl: 'https://example.com/coupon-b.jpg',
  pendingApproval: false,
};
const claimedClaim: Pick<EventClaim, 'status'> = { status: 'claimed' };
const redeemedClaim: Pick<EventClaim, 'status'> = { status: 'redeemed' };

describe('evaluateRedemption（消込の権限）', () => {
  it('出店者は自社クーポンを消込できる', () => {
    expect(
      evaluateRedemption({ type: 'exhibitor', exhibitorId: 'exhibitor-a' }, couponA, claimedClaim),
    ).toEqual({ allowed: true });
  });
  it('出店者は他社のクーポンを消込できない', () => {
    expect(
      evaluateRedemption({ type: 'exhibitor', exhibitorId: 'exhibitor-b' }, couponA, claimedClaim),
    ).toEqual({ allowed: false, reason: 'not-owner' });
  });
  it('主催者はどの出店者のクーポンも消込できる', () => {
    expect(evaluateRedemption({ type: 'organizer' }, couponA, claimedClaim)).toEqual({ allowed: true });
    expect(evaluateRedemption({ type: 'organizer' }, couponB, claimedClaim)).toEqual({ allowed: true });
  });
  it('消込済みは二度消しできない（自社でも主催者でも）', () => {
    expect(
      evaluateRedemption({ type: 'exhibitor', exhibitorId: 'exhibitor-a' }, couponA, redeemedClaim),
    ).toEqual({ allowed: false, reason: 'already-redeemed' });
    expect(evaluateRedemption({ type: 'organizer' }, couponA, redeemedClaim)).toEqual({
      allowed: false,
      reason: 'already-redeemed',
    });
  });
  it('無効化されたクーポンは消込できない', () => {
    expect(
      evaluateRedemption(
        { type: 'exhibitor', exhibitorId: 'exhibitor-a' },
        { ...couponA, active: false },
        claimedClaim,
      ),
    ).toEqual({ allowed: false, reason: 'coupon-inactive' });
  });
  it('他社チェックが最優先（他社の消込済みを持ってきても not-owner）', () => {
    expect(
      evaluateRedemption({ type: 'exhibitor', exhibitorId: 'exhibitor-b' }, couponA, redeemedClaim),
    ).toEqual({ allowed: false, reason: 'not-owner' });
  });
});

describe('filterCoupons（検索）', () => {
  const all = [couponA, couponB];
  it('空のクエリは全件返す', () => {
    expect(filterCoupons(all, '')).toHaveLength(2);
    expect(filterCoupons(all, '  ')).toHaveLength(2);
  });
  it('会社名で検索できる', () => {
    expect(filterCoupons(all, 'ベータ').map((c) => c.id)).toEqual(['coupon-b']);
  });
  it('キーワードで検索できる', () => {
    expect(filterCoupons(all, '飲み物').map((c) => c.id)).toEqual(['coupon-a']);
  });
  it('タイトルで検索できる', () => {
    expect(filterCoupons(all, 'ノベルティ').map((c) => c.id)).toEqual(['coupon-b']);
  });
});

describe('isCouponCapReached（クーポン上限）', () => {
  it('上限未満は登録できる', () => {
    expect(isCouponCapReached(99, 100)).toBe(false);
    expect(isCouponCapReached(0, 100)).toBe(false);
  });
  it('上限に達したら登録できない', () => {
    expect(isCouponCapReached(100, 100)).toBe(true);
    expect(isCouponCapReached(101, 100)).toBe(true);
  });
  it('上限はイベントごとに変えられる前提で判定する', () => {
    expect(isCouponCapReached(100, 200)).toBe(false);
    expect(isCouponCapReached(200, 200)).toBe(true);
  });
});

describe('tallyClaimsByCoupon（取得・消込件数の集計）', () => {
  it('記録がなければ空の Map', () => {
    expect(tallyClaimsByCoupon([]).size).toBe(0);
  });
  it('クーポンごとに取得総数と消込数を数える', () => {
    const tally = tallyClaimsByCoupon([
      { couponId: 'coupon-a', status: 'claimed' },
      { couponId: 'coupon-a', status: 'redeemed' },
      { couponId: 'coupon-a', status: 'redeemed' },
      { couponId: 'coupon-b', status: 'claimed' },
    ]);
    expect(tally.get('coupon-a')).toEqual({ claimedCount: 3, redeemedCount: 2 });
    expect(tally.get('coupon-b')).toEqual({ claimedCount: 1, redeemedCount: 0 });
    expect(tally.get('coupon-c')).toBeUndefined();
  });
  it('全件消込済みなら取得数と消込数が一致する', () => {
    const tally = tallyClaimsByCoupon([
      { couponId: 'coupon-a', status: 'redeemed' },
      { couponId: 'coupon-a', status: 'redeemed' },
    ]);
    expect(tally.get('coupon-a')).toEqual({ claimedCount: 2, redeemedCount: 2 });
  });
});

describe('visibleCatalogCoupons（課金停止中の出店者をカタログから除外）', () => {
  const exhibitor = (id: string, billingSuspended: boolean): EventExhibitor => ({
    id,
    kind: 'shop',
    name: `出店者${id}`,
    description: '',
    chatComment: '',
    chatIconUrl: null,
    imageUrl: null,
    introSections: [],
    company: { overview: '', address: null, url: null, email: null, phone: null },
    pageStyle: 'basic',
    lpPage: null,
    email: `${id}@example.com`,
    hasAccessCode: true,
    lang: 'ja',
    billingSuspended,
    couponPaid: false,
  });

  it('停止中出店者のクーポンだけが消える', () => {
    const result = visibleCatalogCoupons([couponA, couponB], [
      exhibitor('exhibitor-a', false),
      exhibitor('exhibitor-b', true),
    ]);
    expect(result.map((c) => c.id)).toEqual(['coupon-a']);
  });

  it('誰も停止していなければ入力をそのまま返す', () => {
    const coupons = [couponA, couponB];
    const result = visibleCatalogCoupons(coupons, [
      exhibitor('exhibitor-a', false),
      exhibitor('exhibitor-b', false),
    ]);
    expect(result).toBe(coupons);
  });

  it('出店者一覧に無いクーポンは残す（安全側）', () => {
    const result = visibleCatalogCoupons([couponA], []);
    expect(result.map((c) => c.id)).toEqual(['coupon-a']);
  });

  it('課金（paid）で未入金の店舗のクーポンは認証済みでも出ない', () => {
    const result = visibleCatalogCoupons(
      [couponA],
      [{ id: 'exhibitor-a', billingSuspended: false, couponPaid: false }],
      { enabled: true, mode: 'paid' },
    );
    expect(result).toEqual([]);
    const paid = visibleCatalogCoupons(
      [couponA],
      [{ id: 'exhibitor-a', billingSuspended: false, couponPaid: true }],
      { enabled: true, mode: 'paid' },
    );
    expect(paid.map((c) => c.id)).toEqual(['coupon-a']);
  });
});

describe('ID生成', () => {
  it('memberIdForDevice は決定的で端末の識別子そのものを含まない', () => {
    expect(memberIdForDevice('anon-uid-1')).toBe(memberIdForDevice('anon-uid-1'));
    expect(memberIdForDevice('anon-uid-1')).not.toContain('anon-uid-1');
  });
  it('claimId は memberId と couponId の組み合わせ', () => {
    expect(claimIdFor('m1', 'c1')).toBe('m1_c1');
  });
});

describe('normalizeExhibitorProfileInput（お店ページのプロフィール検証）', () => {
  it('紹介文を整え、空の写真URLは null にする', () => {
    expect(
      normalizeExhibitorProfileInput({ description: ' 老舗の甘酒 ', imageUrl: '' }),
    ).toEqual({ description: '老舗の甘酒', imageUrl: null });
    expect(normalizeExhibitorProfileInput({})).toEqual({
      description: '',
      imageUrl: null,
    });
  });

  it('https の写真URLを通す', () => {
    expect(
      normalizeExhibitorProfileInput({
        description: '',
        imageUrl: ' https://example.com/shop.jpg ',
      }),
    ).toEqual({ description: '', imageUrl: 'https://example.com/shop.jpg' });
  });

  it('http のURLと長すぎる紹介文は弾く', () => {
    expect(() =>
      normalizeExhibitorProfileInput({ imageUrl: 'http://example.com/x.jpg' }),
    ).toThrow();
    expect(() =>
      normalizeExhibitorProfileInput({ description: 'あ'.repeat(301) }),
    ).toThrow();
    expect(
      normalizeExhibitorProfileInput({ description: 'あ'.repeat(300) })
        .description,
    ).toHaveLength(300);
  });
});

describe('normalizeExhibitorChatComment（出店者のひとこと）', () => {
  it('前後空白と改行を整える', () => {
    expect(normalizeExhibitorChatComment('  本日も出店中です\n')).toBe(
      '本日も出店中です',
    );
    expect(normalizeExhibitorChatComment('')).toBe('');
    expect(normalizeExhibitorChatComment(undefined)).toBe('');
  });

  it('上限を超えたらエラー、非文字列はエラー', () => {
    expect(() =>
      normalizeExhibitorChatComment(
        'あ'.repeat(MAX_EXHIBITOR_CHAT_COMMENT_LENGTH + 1),
      ),
    ).toThrow();
    expect(() => normalizeExhibitorChatComment(42)).toThrow();
  });
});

describe('normalizeExhibitorChatIconUrl（出店者のチャットアイコン）', () => {
  it('未指定・空は null、https の URL は前後空白を除いて返す', () => {
    expect(normalizeExhibitorChatIconUrl(undefined)).toBeNull();
    expect(normalizeExhibitorChatIconUrl(null)).toBeNull();
    expect(normalizeExhibitorChatIconUrl('')).toBeNull();
    expect(
      normalizeExhibitorChatIconUrl(' https://example.com/shop.jpg '),
    ).toBe('https://example.com/shop.jpg');
  });

  it('https でない URL や非文字列はエラー', () => {
    expect(() =>
      normalizeExhibitorChatIconUrl('http://example.com/shop.jpg'),
    ).toThrow();
    expect(() => normalizeExhibitorChatIconUrl(42)).toThrow();
  });
});

describe('紹介セクション（画像＋文章、最大2段）', () => {
  it('parseIntroSections: 未設定・形式違いは空配列', () => {
    expect(parseIntroSections(undefined)).toEqual([]);
    expect(parseIntroSections(null)).toEqual([]);
    expect(parseIntroSections('x')).toEqual([]);
    expect(parseIntroSections([null, 42, 'x'])).toEqual([]);
  });

  it('parseIntroSections: 中身のある段だけを最大2段まで残す', () => {
    expect(
      parseIntroSections([
        { imageUrl: 'https://example.com/1.jpg', text: ' 一段目 ' },
        { imageUrl: null, text: '' },
        { imageUrl: null, text: '二段目' },
        { imageUrl: 'https://example.com/3.jpg', text: '三段目' },
      ]),
    ).toEqual([
      { imageUrl: 'https://example.com/1.jpg', text: ' 一段目 ' },
      { imageUrl: null, text: '二段目' },
    ]);
  });

  it('normalizeIntroSectionsInput: 整形して空の段は落とす', () => {
    expect(normalizeIntroSectionsInput(undefined)).toEqual([]);
    expect(
      normalizeIntroSectionsInput([
        { imageUrl: ' https://example.com/1.jpg ', text: ' 一段目 ' },
        { imageUrl: '', text: '' },
      ]),
    ).toEqual([{ imageUrl: 'https://example.com/1.jpg', text: '一段目' }]);
    expect(
      normalizeIntroSectionsInput([
        { imageUrl: null, text: '二段目' },
        { imageUrl: 'https://example.com/2.jpg', text: '' },
      ]),
    ).toEqual([
      { imageUrl: null, text: '二段目' },
      { imageUrl: 'https://example.com/2.jpg', text: '' },
    ]);
  });

  it('normalizeIntroSectionsInput: 3段以上・http のURL・長すぎる文章は弾く', () => {
    expect(() =>
      normalizeIntroSectionsInput([
        { imageUrl: null, text: 'a' },
        { imageUrl: null, text: 'b' },
        { imageUrl: null, text: 'c' },
      ]),
    ).toThrow();
    expect(() =>
      normalizeIntroSectionsInput([
        { imageUrl: 'http://example.com/x.jpg', text: '' },
      ]),
    ).toThrow();
    expect(() =>
      normalizeIntroSectionsInput([
        { imageUrl: null, text: 'あ'.repeat(301) },
      ]),
    ).toThrow();
    expect(() => normalizeIntroSectionsInput('x')).toThrow();
    expect(() => normalizeIntroSectionsInput([42])).toThrow();
  });

  it('種類で上限が変わる: 出店者は2段・広告主は3段', () => {
    expect(maxIntroSectionsForKind('shop')).toBe(2);
    expect(maxIntroSectionsForKind('advertiser')).toBe(3);
    const three = [
      { imageUrl: null, text: 'a' },
      { imageUrl: null, text: 'b' },
      { imageUrl: null, text: 'c' },
    ];
    // 広告主は3段まで読み書きできる
    expect(parseIntroSections(three, 'advertiser')).toHaveLength(3);
    expect(normalizeIntroSectionsInput(three, 'advertiser')).toHaveLength(3);
    // 出店者は読み取りで2段に切り、書き込みでは3段を弾く
    expect(parseIntroSections(three, 'shop')).toHaveLength(2);
    expect(parseIntroSections(three)).toHaveLength(2);
    expect(() => normalizeIntroSectionsInput(three, 'shop')).toThrow();
    // 広告主でも4段は弾く
    expect(() =>
      normalizeIntroSectionsInput(
        [...three, { imageUrl: null, text: 'd' }],
        'advertiser',
      ),
    ).toThrow();
  });
});

describe('会社情報（広告主の会社概要・住所・URL・メール・電話番号）', () => {
  it('parseExhibitorCompany: 未設定・形式違いは空の会社情報', () => {
    const empty = {
      overview: '',
      address: null,
      url: null,
      email: null,
      phone: null,
    };
    expect(parseExhibitorCompany(undefined)).toEqual(empty);
    expect(parseExhibitorCompany(null)).toEqual(empty);
    expect(parseExhibitorCompany('x')).toEqual(empty);
    expect(parseExhibitorCompany({ overview: 42, phone: '  ' })).toEqual(empty);
  });

  it('parseExhibitorCompany: 前後空白を除いて読み取る', () => {
    expect(
      parseExhibitorCompany({
        overview: ' 酒造会社です ',
        address: ' 埼玉県飯能市 ',
        url: ' https://example.com ',
        email: ' info@example.com ',
        phone: ' 042-000-0000 ',
      }),
    ).toEqual({
      overview: '酒造会社です',
      address: '埼玉県飯能市',
      url: 'https://example.com',
      email: 'info@example.com',
      phone: '042-000-0000',
    });
  });

  it('normalizeExhibitorCompanyInput: 空文字は未設定（null）に正規化する', () => {
    expect(
      normalizeExhibitorCompanyInput({
        overview: ' 概要 ',
        address: '',
        url: '',
        email: '',
        phone: '',
      }),
    ).toEqual({
      overview: '概要',
      address: null,
      url: null,
      email: null,
      phone: null,
    });
  });

  it('normalizeExhibitorCompanyInput: http のURL・不正なメール・電話は弾く', () => {
    expect(() =>
      normalizeExhibitorCompanyInput({ url: 'http://example.com' }),
    ).toThrow();
    expect(() =>
      normalizeExhibitorCompanyInput({ email: 'not-an-email' }),
    ).toThrow();
    expect(() => normalizeExhibitorCompanyInput({ phone: 'abc' })).toThrow();
    expect(
      normalizeExhibitorCompanyInput({ phone: '+81-42-000-0000' }).phone,
    ).toBe('+81-42-000-0000');
  });

  it('mergeExhibitorCompanyInput: 送られた項目だけ差し替える', () => {
    const current = {
      overview: '旧概要',
      address: '旧住所',
      url: 'https://old.example.com',
      email: 'old@example.com',
      phone: '042-111-1111',
    };
    expect(mergeExhibitorCompanyInput(current, { phone: '042-222-2222' })).toEqual(
      { ...current, phone: '042-222-2222' },
    );
    // 空文字を送ると未設定に戻せる
    expect(mergeExhibitorCompanyInput(current, { url: '' }).url).toBeNull();
    // 送られていない項目は現在値のまま
    expect(mergeExhibitorCompanyInput(current, {})).toEqual(current);
  });
});

describe('normalizeCouponImageUrl（クーポン画像URLの検証）', () => {
  it('未指定・空・非文字列は null（画像なし）にする', () => {
    expect(normalizeCouponImageUrl(undefined)).toBeNull();
    expect(normalizeCouponImageUrl(null)).toBeNull();
    expect(normalizeCouponImageUrl('')).toBeNull();
    expect(normalizeCouponImageUrl('   ')).toBeNull();
    expect(normalizeCouponImageUrl(42)).toBeNull();
  });

  it('https のURLは前後空白を除いて通す', () => {
    expect(normalizeCouponImageUrl(' https://example.com/c.jpg ')).toBe(
      'https://example.com/c.jpg',
    );
  });

  it('https で始まらないURLは弾く', () => {
    expect(() => normalizeCouponImageUrl('http://example.com/c.jpg')).toThrow();
    expect(() => normalizeCouponImageUrl('example.com/c.jpg')).toThrow();
  });
});

describe('validateCouponPhoto（クーポン画像のアップロード検証）', () => {
  it('jpg/png/webp は拡張子を返す', () => {
    expect(validateCouponPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(validateCouponPhoto({ contentType: 'image/png', size: 100 })).toEqual({
      ok: true,
      extension: 'png',
    });
    expect(validateCouponPhoto({ contentType: 'image/webp', size: 100 })).toEqual({
      ok: true,
      extension: 'webp',
    });
  });

  it('対応外の形式・空・5MB超は弾く', () => {
    expect(validateCouponPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(false);
    expect(validateCouponPhoto({ contentType: 'image/png', size: 0 }).ok).toBe(false);
    expect(
      validateCouponPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 }).ok,
    ).toBe(false);
    expect(
      validateCouponPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 }).ok,
    ).toBe(true);
  });

  it('保存先パスは events/{eventId}/coupon-photos/ 配下', () => {
    expect(couponPhotoStoragePath('event-1', 'a.jpg')).toBe(
      'events/event-1/coupon-photos/a.jpg',
    );
  });
});

describe('お店の写真（URL検証・アップロード検証・保存先）', () => {
  it('normalizeExhibitorImageUrl は https を通し、空は null、http は弾く', () => {
    expect(normalizeExhibitorImageUrl(' https://example.com/shop.jpg ')).toBe(
      'https://example.com/shop.jpg',
    );
    expect(normalizeExhibitorImageUrl('')).toBeNull();
    expect(normalizeExhibitorImageUrl(undefined)).toBeNull();
    expect(normalizeExhibitorImageUrl(null)).toBeNull();
    expect(() =>
      normalizeExhibitorImageUrl('http://example.com/shop.jpg'),
    ).toThrow();
  });

  it('validateExhibitorPhoto はクーポン画像と同じ規則（jpg/png/webp・5MB）', () => {
    expect(validateExhibitorPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(validateExhibitorPhoto({ contentType: 'image/webp', size: 100 })).toEqual({
      ok: true,
      extension: 'webp',
    });
    expect(validateExhibitorPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(validateExhibitorPhoto({ contentType: 'image/png', size: 0 }).ok).toBe(
      false,
    );
    expect(
      validateExhibitorPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 })
        .ok,
    ).toBe(false);
    expect(
      validateExhibitorPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 }).ok,
    ).toBe(true);
  });

  it('保存先パスは events/{eventId}/exhibitor-photos/ 配下', () => {
    expect(exhibitorPhotoStoragePath('event-1', 'a.jpg')).toBe(
      'events/event-1/exhibitor-photos/a.jpg',
    );
  });

  it('validateAppIconPhoto はクーポン画像と同じ規則（jpg/png/webp・5MB）', () => {
    expect(validateAppIconPhoto({ contentType: 'image/png', size: 100 })).toEqual({
      ok: true,
      extension: 'png',
    });
    expect(validateAppIconPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(validateAppIconPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(
      validateAppIconPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 })
        .ok,
    ).toBe(false);
    expect(
      validateAppIconPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 }).ok,
    ).toBe(true);
  });

  it('アイコン画像の保存先パスは events/{eventId}/app-icons/ 配下', () => {
    expect(appIconPhotoStoragePath('event-1', 'a.png')).toBe(
      'events/event-1/app-icons/a.png',
    );
  });

  it('validateAiUploadPhoto はクーポン画像と同じ規則（jpg/png/webp・5MB）', () => {
    expect(validateAiUploadPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(validateAiUploadPhoto({ contentType: 'image/png', size: 100 })).toEqual({
      ok: true,
      extension: 'png',
    });
    expect(validateAiUploadPhoto({ contentType: 'image/webp', size: 100 })).toEqual({
      ok: true,
      extension: 'webp',
    });
    expect(validateAiUploadPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(validateAiUploadPhoto({ contentType: 'image/png', size: 0 }).ok).toBe(
      false,
    );
    expect(
      validateAiUploadPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 })
        .ok,
    ).toBe(false);
    expect(
      validateAiUploadPhoto({ contentType: 'image/png', size: 5 * 1024 * 1024 }).ok,
    ).toBe(true);
  });

  it('AIアップロード画像の保存先パスは events/{eventId}/ai-uploads/ 配下', () => {
    expect(aiUploadStoragePath('event-1', 'a.jpg')).toBe(
      'events/event-1/ai-uploads/a.jpg',
    );
  });
});

describe('evaluateShopCouponSubmission（お店の投稿可否と認証待ち判定）', () => {
  const paidShop = { couponPaid: true };
  const unpaidShop = { couponPaid: false };

  it('仕組み全体がオフなら、どの方式・どのお店でも出せない', () => {
    expect(
      evaluateShopCouponSubmission({ enabled: false, mode: 'immediate' }, paidShop),
    ).toEqual({ allowed: false, reason: 'coupons-disabled' });
    expect(
      evaluateShopCouponSubmission({ enabled: false, mode: 'paid' }, paidShop),
    ).toEqual({ allowed: false, reason: 'coupons-disabled' });
  });

  it('そのまま公開（immediate）は即公開になる', () => {
    expect(
      evaluateShopCouponSubmission({ enabled: true, mode: 'immediate' }, unpaidShop),
    ).toEqual({ allowed: true, pendingApproval: false });
  });

  it('認証オン（approval）は認証待ちになる', () => {
    expect(
      evaluateShopCouponSubmission({ enabled: true, mode: 'approval' }, unpaidShop),
    ).toEqual({ allowed: true, pendingApproval: true });
  });

  it('課金（paid）は未入金でも作れて、認証待ちになる', () => {
    expect(
      evaluateShopCouponSubmission({ enabled: true, mode: 'paid' }, paidShop),
    ).toEqual({ allowed: true, pendingApproval: true });
    expect(
      evaluateShopCouponSubmission({ enabled: true, mode: 'paid' }, unpaidShop),
    ).toEqual({ allowed: true, pendingApproval: true });
  });
});

describe('visibleCatalogCoupons（認証待ちの除外）', () => {
  it('認証待ちのクーポンは参拝者カタログに出ない', () => {
    const pending: EventCoupon = { ...couponA, id: 'coupon-pending', pendingApproval: true };
    const result = visibleCatalogCoupons([couponA, pending], [
      { id: 'exhibitor-a', billingSuspended: false },
    ]);
    expect(result.map((c) => c.id)).toEqual(['coupon-a']);
  });
});

describe('広告主ページの形（ベーシック／LP風）', () => {
  it('parseAdvertiserPageStyle: lp だけ LP風、他はベーシックに倒す', () => {
    expect(parseAdvertiserPageStyle('lp')).toBe('lp');
    expect(parseAdvertiserPageStyle('basic')).toBe('basic');
    expect(parseAdvertiserPageStyle(undefined)).toBe('basic');
    expect(parseAdvertiserPageStyle('fancy')).toBe('basic');
  });
  it('normalizeAdvertiserPageStyle: basic/lp 以外は弾く', () => {
    expect(normalizeAdvertiserPageStyle('basic')).toBe('basic');
    expect(normalizeAdvertiserPageStyle('lp')).toBe('lp');
    expect(() => normalizeAdvertiserPageStyle('fancy')).toThrow();
    expect(() => normalizeAdvertiserPageStyle(undefined)).toThrow();
  });
});
