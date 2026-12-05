// @vitest-environment jsdom
// 消込ページの導線テスト。
// お店ページの編集セクションはページ末尾にあり、上部に「お店ページを
// 見る」「お店ページを編集」の入口が無いと出店者がたどり着けなかった
// （2026-12-05 の E2E 指摘）。上部の入口と、アンカー先のセクションが
// 出ることを守る。広告主（kind 'advertiser'）には出さない。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

// セッションの合成 uid（テストごとに入れ替える）。
// 既定はこのイベントの出店者（shop1）のセッション。
let fakeUid = `exhibitor:${EVENT_ID}:shop1`;

const fakeUser = {
  email: null,
  get uid() {
    return fakeUid;
  },
  getIdToken: async () => 'fake-token',
};

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
  signInWithCustomToken: async () => {},
  signOut: async () => {},
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    async start() {}
    async stop() {}
    async clear() {}
  },
}));

let exhibitorKind = 'shop';
let fetchUrls: string[] = [];

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  exhibitorKind = 'shop';
  fakeUid = `exhibitor:${EVENT_ID}:shop1`;
  fetchUrls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      fetchUrls.push(url);
      if (url.includes('/exhibitor-me')) {
        return jsonResponse({
          exhibitor: {
            id: 'shop1',
            name: 'テスト屋台',
            lang: 'ja',
            kind: exhibitorKind,
            description: '紹介文です',
            imageUrl: null,
          },
        });
      }
      if (url.includes('/exhibitor-coupons')) {
        return jsonResponse({ coupons: [] });
      }
      if (url.includes('/shop-ad')) {
        return jsonResponse({ enabled: false, price: null, freeMode: false, ad: {} });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderRedeem() {
  const { default: RedeemPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<RedeemPage />);
  });
  // exhibitor-me / exhibitor-coupons の非同期読み込みを反映させる
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('消込ページのお店ページ導線', () => {
  it('出店（shop）には上部に「お店ページを見る」「お店ページを編集」が出て、編集セクションにアンカーが付く', async () => {
    const { container, root } = await renderRedeem();
    const viewLink = container.querySelector(
      `a[href="/e/${EVENT_ID}/exhibitors/shop1"]`,
    );
    expect(viewLink?.textContent).toContain('お店ページを見る');
    const editLink = container.querySelector('a[href="#exhibitor-profile"]');
    expect(editLink?.textContent).toContain('お店ページを編集');
    const section = container.querySelector('section#exhibitor-profile');
    expect(section).not.toBeNull();
    expect(section?.textContent).toContain('お店ページ');
    await act(async () => root.unmount());
  });

  it('広告主（advertiser）にはお店ページの入口も編集セクションも出ない', async () => {
    exhibitorKind = 'advertiser';
    const { container, root } = await renderRedeem();
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitors/shop1"]`),
    ).toBeNull();
    expect(container.querySelector('a[href="#exhibitor-profile"]')).toBeNull();
    expect(container.querySelector('section#exhibitor-profile')).toBeNull();
    await act(async () => root.unmount());
  });
});

describe('別イベントの出店者セッション保持中', () => {
  it('このイベントのログインフォームと案内が出て、exhibitor-me を引かない', async () => {
    // 同じメールアドレスで他イベントにも出店し、そちらのセッションが
    // 生きている状態でこの画面を開いたケース。以前はログインフォームが
    // 出ず「このイベントに登録されていません」の誤案内になっていた。
    fakeUid = 'exhibitor:OTHER_EVENT:shop9';
    const { container, root } = await renderRedeem();
    // このイベントのログインフォームが出る
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    // 別イベントのセッション保持中の案内が出る
    expect(container.textContent).toContain(
      '別のイベントの出店者としてログイン中です',
    );
    // 消込画面（お店ページ導線）は出ない
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitors/shop1"]`),
    ).toBeNull();
    // このイベントの出店者でないセッションでは exhibitor-me を引かない
    expect(fetchUrls.some((u) => u.includes('/exhibitor-me'))).toBe(false);
    await act(async () => root.unmount());
  });
});
