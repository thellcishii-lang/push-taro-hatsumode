// @vitest-environment jsdom
// components/ExhibitorProfileSection.test.tsx
// 編集パネルの「お店のプレビュー」:
// - 「ページでの見え方」は iframe ではなく、来場者と同じ公開APIの
//   内容を実ページ共用の描画（ShopPageView）で出すこと
//   （クーポンや紹介セクションまで実ページどおりに出る）。
// - 実ページの形は特設サイトと同じヒーロー（写真を全幅で敷いて
//   店名・紹介文を重ねる）＋赤帯＋お店一覧へ戻る、であること。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExhibitorProfileSection from './ExhibitorProfileSection';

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

const SHOP = {
  id: 'shop1',
  name: 'テスト屋台',
  kind: 'shop',
  description: '紹介文です',
  imageUrl: 'https://example.com/shop.jpg',
  chatComment: '一言です',
  introSections: [
    { imageUrl: 'https://example.com/intro.jpg', text: '紹介セクション本文' },
  ],
  company: { overview: '', address: null, url: null, email: null, phone: null },
};

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/exhibitors/shop1')) {
        return jsonResponse({
          exhibitor: {
            id: 'shop1',
            name: 'テスト屋台',
            description: '紹介文です',
            imageUrl: 'https://example.com/shop.jpg',
            introSections: SHOP.introSections,
          },
          coupons: [
            {
              id: 'c1',
              title: '公開クーポン',
              description: 'クーポン説明',
              imageUrl: null,
            },
          ],
          chat: { visible: false, inquiryAvailable: false, openAvailable: false },
        });
      }
      if (url.includes('/public')) {
        return jsonResponse({
          event: { name: 'テスト神社 初詣', defaultLocale: 'ja' },
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPanel() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callApi = vi.fn(async (path: string) => {
    if (path.includes('/exhibitor-me')) return { exhibitor: SHOP };
    if (path.includes('/shop-ad')) {
      return { enabled: false, price: null, freeMode: false, ad: {} };
    }
    return {};
  });
  await act(async () => {
    root.render(
      React.createElement(ExhibitorProfileSection, {
        eventId: 'event-1',
        locale: 'ja',
        callApi,
        kind: 'shop',
        onClose: () => {},
      }),
    );
  });
  await flush();
  return { container, root };
}

function findButton(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    (b.textContent ?? '').includes(label),
  );
}

describe('ExhibitorProfileSection のお店プレビュー', () => {
  it('「ページでの見え方」は iframe を使わず、公開APIの内容（クーポン・紹介セクション）まで実ページどおりに出る', async () => {
    const { container, root } = await renderPanel();

    const previewButton = findButton(container, 'お店のプレビュー');
    expect(previewButton).toBeDefined();
    await act(async () => {
      previewButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();

    const dialogs = container.querySelectorAll('[role="dialog"]');
    const previewDialog = dialogs[dialogs.length - 1];
    expect(previewDialog).toBeDefined();
    // 既定は一覧タブ
    expect(previewDialog.textContent).toContain('お店一覧での見え方');

    const pageTab = findButton(previewDialog as HTMLElement, 'お店ページでの見え方');
    expect(pageTab).toBeDefined();
    await act(async () => {
      pageTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();

    // iframe は使わない
    expect(previewDialog.querySelector('iframe')).toBeNull();
    // 公開APIの内容が出る（イベント名・紹介セクション）
    expect(previewDialog.textContent).toContain('テスト神社 初詣');
    expect(previewDialog.textContent).toContain('紹介セクション本文');
    // クーポンはタイル式で既定は閉じた状態（参拝者トップと同じ作法）。
    // タイルを押すとクーポンが出る
    expect(previewDialog.textContent).not.toContain('公開クーポン');
    const couponTile = findButton(
      previewDialog as HTMLElement,
      'このお店のクーポン',
    );
    expect(couponTile).toBeDefined();
    await act(async () => {
      couponTile?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();
    expect(previewDialog.textContent).toContain('公開クーポン');
    // メイン写真はヒーローとして全幅に敷かれている（特設サイトと
    // 同じく objectFit: cover で全面表示し、店名が重なる）
    const mainImage = previewDialog.querySelector(
      'img[src="https://example.com/shop.jpg"]',
    ) as HTMLImageElement | null;
    expect(mainImage).not.toBeNull();
    expect(mainImage?.style.objectFit).toBe('cover');
    expect(mainImage?.style.position).toBe('absolute');
    // 赤帯（店名）と「お店一覧へ戻る」が出る。ただしプレビューでは
    // リンクにはしない（たどれない見た目だけ）
    expect(previewDialog.textContent).toContain('テスト屋台');
    expect(previewDialog.textContent).toContain('お店一覧へ戻る');
    // プレビューの中には消込画面への戻りボタンやトップへの戻りリンクは無い
    expect(previewDialog.textContent).not.toContain('消込画面に戻る');
    expect(previewDialog.textContent).not.toContain('出店者画面に戻る');
    expect(
      previewDialog.querySelector('a[href="/e/event-1"]'),
    ).toBeNull();

    root.unmount();
  });
});
