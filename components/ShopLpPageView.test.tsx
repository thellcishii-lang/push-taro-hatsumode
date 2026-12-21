// @vitest-environment jsdom
// components/ShopLpPageView.test.tsx
// お店ページのLP風描画:
// - スロットが埋まっている段だけが出て、空の段は見出しごと出ないこと
// - メニューの価格表示（元価格→クーポン価格＋引き額／価格のみ／価格なし）
// - クーポンがあるときだけ下部固定バーが出ること
// - LPでないお店は今まで通りのベーシック描画のままであること
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ShopLpPageView from './ShopLpPageView';
import ShopPageView, {
  type ShopPageCoupon,
  type ShopPageExhibitor,
} from './ShopPageView';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(null);
    return () => {};
  },
  signInAnonymously: async () => {},
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

afterEach(() => {
  document.body.innerHTML = '';
});

async function render(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

const FULL_EXHIBITOR: ShopPageExhibitor = {
  id: 'shop1',
  name: 'たこ焼き八福',
  description: '紹介文です',
  imageUrl: 'https://example.com/hero.jpg',
  introSections: [],
  pageStyle: 'lp',
  lpPage: {
    catchCopy: '外はカリッと、中はとろ〜り。',
    shop: {
      sellingPoints: [
        { title: '出汁が決め手', text: '鰹と昆布の自家製出汁' },
        { title: '焼きたて提供', text: '注文ごとに焼き上げ' },
      ],
      menuItems: [
        {
          name: '八福たこ焼き 8個',
          description: '看板メニューです',
          price: 600,
          couponPrice: 500,
          imageUrl: 'https://example.com/menu.jpg',
          badge: '人気 No.1',
        },
        {
          name: 'ねぎポン酢たこ焼き',
          description: 'さっぱり味',
          price: 650,
          couponPrice: null,
          imageUrl: null,
          badge: '',
        },
        {
          name: '価格なし商品',
          description: '説明だけの商品',
          price: null,
          couponPrice: null,
          imageUrl: null,
          badge: '',
        },
      ],
      story: {
        quote: '焼きたてをお渡しします。',
        body: '地元で12年続けています。',
        ownerName: '店主 八福健一',
        imageUrl: null,
      },
      galleryImages: [
        'https://example.com/g1.jpg',
        'https://example.com/g2.jpg',
      ],
      shopInfo: {
        hours: '9:00〜17:00',
        location: '屋台エリア 3番',
        access: '駅から徒歩12分',
        payment: '現金・PayPay',
        period: '12/31〜1/3',
      },
    },
    advertiser: null,
  },
};

const COUPONS: ShopPageCoupon[] = [
  {
    id: 'c1',
    title: '全品100円引き',
    description: '1人1回まで',
    imageUrl: null,
  },
];

function findArticle(container: HTMLElement, text: string) {
  return Array.from(container.querySelectorAll('article')).find((a) =>
    (a.textContent ?? '').includes(text),
  );
}

describe('ShopLpPageView（スロットあり）', () => {
  it('ヒーロー・こだわり・お品書き・ストーリー・ギャラリー・出店情報・クーポン・固定バーを出す', async () => {
    const { container, root } = await render(
      React.createElement(ShopLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        exhibitor: FULL_EXHIBITOR,
        coupons: COUPONS,
        chatInfo: { visible: true, inquiryAvailable: true, openAvailable: true },
      }),
    );
    const text = container.textContent ?? '';
    // ヒーロー
    expect(text).toContain('たこ焼き八福');
    expect(text).toContain('外はカリッと、中はとろ〜り。');
    expect(text).toContain('テスト神社 初詣');
    expect(text).toContain('屋台エリア 3番');
    const heroPrice = container.querySelector('.lpp-hero-price');
    expect(heroPrice?.textContent).toContain('500円');
    expect(heroPrice?.textContent).toContain('600円');
    // こだわり
    expect(text).toContain('POINT 01');
    expect(text).toContain('出汁が決め手');
    // お品書き
    expect(text).toContain('お品書き');
    expect(text).toContain('人気 No.1');
    // ストーリー・ギャラリー・出店情報
    expect(text).toContain('こだわり');
    expect(text).toContain('焼きたてをお渡しします。');
    expect(text).toContain('店主 八福健一');
    expect(text).toContain('ギャラリー');
    expect(text).toContain('出店情報');
    expect(text).toContain('営業時間');
    expect(text).toContain('9:00〜17:00');
    expect(text).toContain('お支払い');
    // クーポンカードと固定バー
    expect(text).toContain('全品100円引き');
    expect(text).toContain('1人1回まで');
    const sticky = container.querySelector('.lpp-sticky');
    expect(sticky).not.toBeNull();
    expect(sticky?.textContent).toContain('クーポン価格');
    expect(sticky?.textContent).toContain('500円');
    expect(sticky?.querySelector('a[href="/e/event-1"]')).not.toBeNull();
    // チャットはベーシックと同じ導線で残る
    expect(text).toContain('お店への問い合わせ');
    expect(container.querySelector('a[href="/e/event-1/chat"]')).not.toBeNull();
    expect(
      container.querySelector('a[href="/e/event-1/chat/open/shop1"]'),
    ).not.toBeNull();
    // 戻るリンク
    expect(text).toContain('お店一覧へ戻る');
    root.unmount();
  });

  it('メニューの価格表示: クーポン価格ありは元価格と引き額、価格のみは価格だけ、価格なしは価格行なし', async () => {
    const { container, root } = await render(
      React.createElement(ShopLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        exhibitor: FULL_EXHIBITOR,
        coupons: COUPONS,
        chatInfo: null,
      }),
    );
    const pair = findArticle(container, '八福たこ焼き 8個');
    expect(pair?.textContent).toContain('600円');
    expect(pair?.textContent).toContain('500円');
    expect(pair?.textContent).toContain('クーポンで100円引き');

    const priceOnly = findArticle(container, 'ねぎポン酢たこ焼き');
    expect(priceOnly?.textContent).toContain('650円');
    expect(priceOnly?.textContent).not.toContain('引き');

    const noPrice = findArticle(container, '価格なし商品');
    expect(noPrice).toBeDefined();
    expect(noPrice?.querySelector('.lpp-menu-price')).toBeNull();
    expect(noPrice?.textContent).not.toContain('円');
    root.unmount();
  });
});

describe('ShopLpPageView（スロットが薄い）', () => {
  it('空の段は見出しごと出ず、固定バーもクーポンカードも出ない。紹介文は落とさない', async () => {
    const thin: ShopPageExhibitor = {
      id: 'shop2',
      name: '薄いお店',
      description: '紹介文だけのお店です',
      imageUrl: null,
      introSections: [{ imageUrl: null, text: '紹介セクション本文' }],
      pageStyle: 'lp',
      lpPage: {
        catchCopy: '',
        shop: {
          sellingPoints: [],
          menuItems: [],
          story: null,
          galleryImages: [],
          shopInfo: { hours: '', location: '', access: '', payment: '', period: '' },
        },
        advertiser: null,
      },
    };
    const { container, root } = await render(
      React.createElement(ShopLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        exhibitor: thin,
        coupons: [],
        chatInfo: null,
      }),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('薄いお店');
    expect(text).toContain('紹介セクション本文');
    const headings = Array.from(container.querySelectorAll('h2')).map(
      (h) => h.textContent,
    );
    expect(headings).toEqual([]);
    expect(text).not.toContain('お品書き');
    expect(text).not.toContain('出店情報');
    expect(container.querySelector('.lpp-coupon-card')).toBeNull();
    expect(container.querySelector('.lpp-sticky')).toBeNull();
    root.unmount();
  });
});

describe('ShopPageView のLP切り替え', () => {
  it('LPでないお店はベーシック描画のまま（LPの地が出ない）', async () => {
    const basic: ShopPageExhibitor = {
      id: 'shop3',
      name: 'ベーシック屋台',
      description: '紹介文です',
      imageUrl: 'https://example.com/basic.jpg',
      introSections: [{ imageUrl: null, text: '紹介セクション本文' }],
    };
    const { container, root } = await render(
      React.createElement(ShopPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        exhibitor: basic,
        coupons: COUPONS,
        chatInfo: null,
        loaded: true,
      }),
    );
    expect(container.querySelector('.lpp-root')).toBeNull();
    expect(container.textContent).toContain('このお店のクーポン');
    expect(container.textContent).toContain('紹介セクション本文');
    expect(container.textContent).toContain('お店一覧へ戻る');
    root.unmount();
  });

  it('LPスロットがあるお店は ShopPageView 経由でもLP描画になる', async () => {
    const { container, root } = await render(
      React.createElement(ShopPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        exhibitor: FULL_EXHIBITOR,
        coupons: COUPONS,
        chatInfo: null,
        loaded: true,
      }),
    );
    expect(container.querySelector('.lpp-root')).not.toBeNull();
    expect(container.textContent).toContain('お品書き');
    root.unmount();
  });
});
