// @vitest-environment jsdom
// components/AdvertiserLpPageView.test.tsx
// 広告主ページのLP風描画:
// - 魅力・料金プラン・アクセス・CTA・固定バーがスロットどおり出ること
// - 魅力スロットが空のときは紹介セクションが魅力の段になること
// - 空の段（プラン・アクセス・CTA）は見出しごと出ないこと
// - プレビューではリンクがたどれないこと
// - ベーシック描画では中身の無い紹介セクションが出ないこと
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AdvertiserLpPageView from './AdvertiserLpPageView';
import AdvertiserPageView from './AdvertiserPageView';
import type { PublicAd } from './AdsPublic';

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

const FULL_AD: PublicAd = {
  exhibitorId: 'ad1',
  advertiserName: '飯能温泉旅館ゆの里',
  kind: 'advertiser',
  imageUrl: 'https://example.com/onsen.jpg',
  title: '初詣プラン受付中',
  text: '広告の本文です',
  linkUrl: null,
  coupon: { id: 'ac1', title: '入浴100円引き', description: '受付で提示' },
  company: {
    overview: '山あいの静けさに包まれた温泉旅館です。',
    address: 'テスト市ゆの里町1-2-3',
    url: 'https://example.com/yunosato',
    email: null,
    phone: '042-000-0000',
  },
  introSections: [],
  pageStyle: 'lp',
  lpPage: {
    catchCopy: '湯けむりに包まれて。',
    shop: null,
    advertiser: {
      benefits: [
        {
          title: '源泉かけ流し',
          body: '42度の湯は身体の芯から温まります。',
          imageUrl: 'https://example.com/bath.jpg',
          dataTags: ['源泉42.3℃', '単純温泉'],
        },
      ],
      plans: [
        {
          name: '日帰り入浴',
          description: 'タオル付き',
          price: 1200,
          priceBefore: null,
          unit: '大人1名',
          recommended: false,
        },
        {
          name: '初詣プラン',
          description: '1泊2食付き',
          price: 15800,
          priceBefore: 18000,
          unit: '1名',
          recommended: true,
        },
      ],
      access: {
        transport: '神社から車で8分',
        busTimes: '毎時00分発',
        hours: '10:00〜21:00',
      },
      cta: {
        heading: '初詣のあとは湯けむりのなかで',
        body: '数量限定です。',
        buttonLabel: 'Webで予約する',
        buttonUrl: 'https://example.com/reserve',
      },
    },
  },
};

describe('AdvertiserLpPageView（スロットあり）', () => {
  it('ヒーロー・ご紹介・魅力・プラン・アクセス・広告・CTA・固定バーを出す', async () => {
    const { container, root } = await render(
      React.createElement(AdvertiserLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        ad: FULL_AD,
      }),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('飯能温泉旅館ゆの里');
    expect(text).toContain('湯けむりに包まれて。');
    // ご紹介
    expect(text).toContain('ご紹介');
    expect(text).toContain('山あいの静けさに包まれた温泉旅館です。');
    // 魅力
    expect(text).toContain('魅力・特長');
    expect(text).toContain('源泉かけ流し');
    expect(text).toContain('源泉42.3℃');
    // プラン（割引前→価格＋おすすめ）
    expect(text).toContain('料金プラン');
    expect(text).toContain('日帰り入浴');
    expect(text).toContain('1,200円');
    expect(text).toContain('18,000円');
    expect(text).toContain('15,800円');
    expect(text).toContain('おすすめ');
    // アクセス
    expect(text).toContain('アクセス');
    expect(text).toContain('テスト市ゆの里町1-2-3');
    expect(text).toContain('神社から車で8分');
    expect(text).toContain('毎時00分発');
    expect(text).toContain('10:00〜21:00');
    // 掲載中の広告（クーポン取得の導線は AdCard のまま）
    expect(text).toContain('掲載中の広告');
    expect(text).toContain('入浴100円引き');
    // CTA
    expect(text).toContain('初詣のあとは湯けむりのなかで');
    const ctaLink = container.querySelector(
      'a[href="https://example.com/reserve"]',
    );
    expect(ctaLink).not.toBeNull();
    expect(ctaLink?.textContent).toContain('Webで予約する');
    expect(
      container.querySelector('a[href="tel:042-000-0000"]'),
    ).not.toBeNull();
    // 固定バー（最安プラン＋ボタン）
    const sticky = container.querySelector('.lpp-sticky');
    expect(sticky).not.toBeNull();
    expect(sticky?.textContent).toContain('日帰り入浴');
    expect(sticky?.textContent).toContain('1,200円');
    // 戻るリンク
    expect(
      container.querySelector('a[href="/e/event-1/ads"]'),
    ).not.toBeNull();
    root.unmount();
  });

  it('プレビューではCTA・電話・戻るリンクがたどれない', async () => {
    const { container, root } = await render(
      React.createElement(AdvertiserLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        ad: FULL_AD,
        preview: true,
        hasLiveAd: true,
      }),
    );
    expect(container.textContent).toContain('Webで予約する');
    expect(
      container.querySelector('a[href="https://example.com/reserve"]'),
    ).toBeNull();
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(container.querySelector('a[href="/e/event-1/ads"]')).toBeNull();
    root.unmount();
  });
});

describe('AdvertiserLpPageView（スロットが薄い）', () => {
  it('魅力スロットが空なら紹介セクションが魅力の段になり、空のプラン・アクセス・CTAは出ない', async () => {
    const thin: PublicAd = {
      ...FULL_AD,
      coupon: null,
      company: {
        overview: '',
        address: null,
        url: null,
        email: null,
        phone: null,
      },
      introSections: [
        { imageUrl: 'https://example.com/intro.jpg', text: '紹介セクションの魅力' },
      ],
      lpPage: {
        catchCopy: '',
        shop: null,
        advertiser: {
          benefits: [],
          plans: [],
          access: { transport: '', busTimes: '', hours: '' },
          cta: { heading: '', body: '', buttonLabel: '', buttonUrl: null },
        },
      },
    };
    const { container, root } = await render(
      React.createElement(AdvertiserLpPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        ad: thin,
      }),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('魅力・特長');
    expect(text).toContain('紹介セクションの魅力');
    const headings = Array.from(container.querySelectorAll('h2')).map(
      (h) => h.textContent,
    );
    expect(headings).not.toContain('料金プラン');
    expect(headings).not.toContain('アクセス');
    expect(headings).not.toContain('ご紹介');
    expect(container.querySelector('.lpp-adcta')).toBeNull();
    expect(container.querySelector('.lpp-sticky')).toBeNull();
    root.unmount();
  });
});

describe('AdvertiserPageView（ベーシック）', () => {
  it('中身の無い紹介セクションは出ない', async () => {
    const basic: PublicAd = {
      ...FULL_AD,
      pageStyle: 'basic',
      lpPage: null,
      introSections: [
        { imageUrl: null, text: '' },
        { imageUrl: null, text: '本文ありのセクション' },
        { imageUrl: null, text: '  ' },
      ],
    };
    const { container, root } = await render(
      React.createElement(AdvertiserPageView, {
        eventId: 'event-1',
        locale: 'ja',
        eventName: 'テスト神社 初詣',
        ad: basic,
        loading: false,
      }),
    );
    expect(container.querySelector('.lpp-root')).toBeNull();
    expect(container.textContent).toContain('本文ありのセクション');
    // article は広告カード1件＋紹介セクション1件だけ
    expect(container.querySelectorAll('article').length).toBe(2);
    root.unmount();
  });
});
