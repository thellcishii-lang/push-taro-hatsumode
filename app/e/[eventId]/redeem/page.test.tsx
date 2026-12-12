// @vitest-environment jsdom
// 消込ページの導線テスト。
// 「お店ページを見る」は別タブで開くと戻り先が参拝者ページになるため、
// 消込画面の上に iframe で重ねて開く（2026-12-06 の E2E 指摘）。
// 押すと重ね表示が開き、閉じると消込画面がそのまま残ることを守る。
// 「チャットを開く」も同じ重ね表示に統一した（同日の追加指摘）。
// 同日の追加指摘: 入口は影のある浮いたボタンに統一し、「チャットを
// 開く」には未読バッジ（集計 API の totalUnread）を出す。入口の並びは
// 2列グリッドの角丸タイルにする（ピルの縦並びは古く見えるため）。重ね表示を
// 閉じたら未読を取り直す。重ね表示の URL には埋め込みマーカー
// （?embed=1）が付き、中の画面が iframe の入れ子を作らない。
// 2026-12-07 の追加仕様: 編集エリアは画面下部に置かず、「お店ページを
// 編集／会社情報を編集」のタイルから開く編集パネル（重ね表示）へ
// 丸ごと移した。消込画面自体に編集エリアが出ないこと、タイルを押すと
// パネルが開くこと（出店者は AI連携＋お店のプレビュー、広告主は
// AI連携＋広告プレビュー＋広告主ページプレビュー）、閉じると消込画面に
// 戻ることを守る。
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
// チャット集計 API の応答（未読バッジのテスト用）
let chatTotalUnread = 0;
let chatFetchCount = 0;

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
  chatTotalUnread = 0;
  chatFetchCount = 0;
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
      if (url.includes('/chat/exhibitor')) {
        chatFetchCount += 1;
        return jsonResponse({ totalUnread: chatTotalUnread });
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

function findViewShopButton(container: HTMLElement) {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('お店ページを見る'),
  );
}

function findEditButton(container: HTMLElement) {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('お店ページを編集'),
  );
}

describe('消込ページのお店ページ導線', () => {
  it('出店（shop）には上部に「お店ページを見る」「お店ページを編集」が出て、編集エリアは画面内に出ない', async () => {
    const { container, root } = await renderRedeem();
    // 「お店ページを見る」は別タブのリンクではなくボタン（重ね表示の入口）
    expect(findViewShopButton(container)).toBeDefined();
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitors/shop1"]`),
    ).toBeNull();
    // 編集の入口はアンカーではなくボタン（重ね表示の編集パネルを開く）
    expect(container.querySelector('a[href="#exhibitor-profile"]')).toBeNull();
    expect(container.querySelector('section#exhibitor-profile')).toBeNull();
    const editButton = findEditButton(container);
    expect(editButton).toBeDefined();
    // 編集エリア（現在の内容の表示）は消込画面自体には出ていない
    expect(container.textContent).not.toContain('紹介文です');
    expect(container.textContent).not.toContain('お店のプレビュー');
    await act(async () => root.unmount());
  });

  it('「お店ページを編集」を押すと編集パネルが開き、閉じると消込画面に戻る', async () => {
    const { container, root } = await renderRedeem();
    const editButton = findEditButton(container);
    expect(editButton).toBeDefined();
    await act(async () => {
      editButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // パネルには AI連携とお店のプレビューが出る（現在の内容も見える）
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('AI連携');
    expect(dialog?.textContent).toContain('お店のプレビュー');
    expect(dialog?.textContent).toContain('紹介文です');
    // 背面の消込画面はアンマウントされず残っている
    expect(container.textContent).toContain('テスト屋台');
    const closeButton = Array.from(dialog!.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    expect(closeButton).toBeDefined();
    await act(async () => {
      closeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // 閉じた後も消込画面はそのまま使える
    expect(findEditButton(container)).toBeDefined();
    await act(async () => root.unmount());
  });

  it('「お店ページを見る」を押すとお店ページが重ねて開き、閉じると消込画面に戻る', async () => {
    const { container, root } = await renderRedeem();
    const viewButton = findViewShopButton(container);
    expect(viewButton).toBeDefined();
    await act(async () => {
      viewButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    // 埋め込みマーカー付きで開く（中の画面が入れ子を作らないため）
    expect(iframe?.getAttribute('src')).toBe(
      `/e/${EVENT_ID}/exhibitors/shop1?embed=1`,
    );
    // 背面の消込画面はアンマウントされず残っている
    expect(container.textContent).toContain('テスト屋台');
    const closeButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    expect(closeButton).toBeDefined();
    await act(async () => {
      closeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('iframe')).toBeNull();
    // 閉じた後も消込画面はそのまま使える
    expect(findViewShopButton(container)).toBeDefined();
    await act(async () => root.unmount());
  });

  it('「チャットを開く」を押すと出店者チャットが重ねて開き、閉じると消込画面に戻る', async () => {
    const { container, root } = await renderRedeem();
    const chatButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('チャットを開く'),
    );
    expect(chatButton).toBeDefined();
    // 画面遷移のリンクではなくなっている
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitor/chat"]`),
    ).toBeNull();
    await act(async () => {
      chatButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      `/e/${EVENT_ID}/exhibitor/chat?embed=1`,
    );
    const closeButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    await act(async () => {
      closeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('iframe')).toBeNull();
    await act(async () => root.unmount());
  });

  it('広告主（advertiser）にはお店ページの入口は出ないが、「会社情報を編集」から編集パネル（AI連携・広告主ページプレビュー）が開く', async () => {
    exhibitorKind = 'advertiser';
    const { container, root } = await renderRedeem();
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitors/shop1"]`),
    ).toBeNull();
    expect(findViewShopButton(container)).toBeUndefined();
    expect(container.querySelector('a[href="#exhibitor-profile"]')).toBeNull();
    expect(container.querySelector('section#exhibitor-profile')).toBeNull();
    // 編集エリアは消込画面自体には出ていない
    expect(container.textContent).not.toContain('広告主ページプレビュー');
    const editButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('会社情報を編集'),
    );
    expect(editButton).toBeDefined();
    await act(async () => {
      editButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('AI連携');
    expect(dialog?.textContent).toContain('広告主ページプレビュー');
    await act(async () => root.unmount());
  });
});

describe('消込ページのチャット未読バッジと入口ボタン', () => {
  function findChatButton(container: HTMLElement) {
    return Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('チャットを開く'),
    );
  }

  it('未読が1件以上あると「チャットを開く」に件数バッジが出る', async () => {
    chatTotalUnread = 3;
    const { container, root } = await renderRedeem();
    const chatButton = findChatButton(container);
    expect(chatButton).toBeDefined();
    expect(chatButton?.textContent).toContain('3');
    // 入口は影のある浮いたボタンになっている
    expect(chatButton?.style.boxShadow).not.toBe('');
    await act(async () => root.unmount());
  });

  it('未読が0ならバッジは出ない', async () => {
    chatTotalUnread = 0;
    const { container, root } = await renderRedeem();
    const chatButton = findChatButton(container);
    expect(chatButton).toBeDefined();
    expect(chatButton?.textContent).not.toMatch(/\d/);
    await act(async () => root.unmount());
  });

  it('チャットの重ね表示を閉じると未読を取り直してバッジが更新される', async () => {
    chatTotalUnread = 2;
    const { container, root } = await renderRedeem();
    expect(chatFetchCount).toBe(1);
    expect(findChatButton(container)?.textContent).toContain('2');
    await act(async () => {
      findChatButton(container)?.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );
    });
    expect(container.querySelector('iframe')).not.toBeNull();
    // チャット側で既読になった想定
    chatTotalUnread = 0;
    const closeButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    await act(async () => {
      closeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(chatFetchCount).toBe(2);
    expect(findChatButton(container)?.textContent).not.toMatch(/\d/);
    await act(async () => root.unmount());
  });

  it('上部の入口はすべて影のある浮いたボタンになっている', async () => {
    const { container, root } = await renderRedeem();
    const viewButton = findViewShopButton(container);
    expect(viewButton?.style.boxShadow).not.toBe('');
    const editButton = findEditButton(container);
    expect(editButton).toBeDefined();
    expect(editButton?.style.boxShadow).not.toBe('');
    await act(async () => root.unmount());
  });

  it('上部の入口は2列グリッドの角丸タイルで並ぶ', async () => {
    const { container, root } = await renderRedeem();
    const chatButton = findChatButton(container);
    expect(chatButton).toBeDefined();
    const grid = chatButton?.parentElement as HTMLElement | null;
    expect(grid?.style.display).toBe('grid');
    expect(grid?.style.gridTemplateColumns).toBe('1fr 1fr');
    // ハーネスでは特設サイトが無効なので、タイルは3つ（チャット・
    // お店ページを見る・お店ページを編集）。有効な実画面では
    // 特設サイトが加わって4つ（2列×2段）になる。
    const tiles = Array.from(grid?.children ?? []);
    expect(tiles.length).toBe(3);
    expect(tiles).toContain(chatButton);
    expect(tiles).toContain(findViewShopButton(container));
    expect(tiles).toContain(findEditButton(container));
    for (const tile of tiles) {
      expect((tile as HTMLElement).style.borderRadius).toBe('16px');
    }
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
