// @vitest-environment jsdom
// サイト編集画面の描画回帰テスト。
// 認証状態が「未確定 → ログイン済み」に切り替わってもフックの数が
// 変わらず、実データ相当の設定で最後まで描画できることを守る
// （PR #40 でフックを早期リターンの後ろに置いて落ちた事故の再発防止）。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { parseSiteSettings } from '@/lib/event-site';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const fakeUser = {
  email: 'info@push-taro.com',
  getIdToken: async () => 'fake-token',
};

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
  signOut: async () => {},
  signInWithEmailAndPassword: async () => {},
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: 'S4G1nGh3lnmlgJEPC3W2' }),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/event-admin/S4G1nGh3lnmlgJEPC3W2/site',
}));

const settings = parseSiteSettings({
  themeColor: '#8e2a32',
  topVisual: {
    mode: 'scrub',
    images: [
      'https://example.com/frame-1.jpg',
      'https://example.com/frame-2.jpg',
      'https://example.com/frame-3.jpg',
      'https://example.com/frame-4.jpg',
      'https://example.com/frame-5.jpg',
      'https://example.com/frame-6.jpg',
      'https://example.com/frame-7.jpg',
    ],
  },
  topBlocks: [],
  mapAddress: '埼玉県日高市新堀833',
  mapNote: 'JR川越線・八高線 高麗川駅から徒歩約20分',
  organizerName: '森里神社',
  organizerProfile: '森里の鎮守です。',
  organizerContact: '042-000-0000',
  notices: [
    {
      date: '2026-12-05',
      text: '令和9年の初詣は1月10日まで。元日は歳旦祭と新年祈祷を行います。駐車場に限りがありますので、公共交通機関をご利用ください。',
    },
  ],
  timetable: [
    { time: '00:00', title: '歳旦祭', note: '新年最初の神事です' },
    { time: '08:30', title: '授与所 受付開始', note: 'お守り・御朱印の授与は17:00まで' },
    { time: '10:00', title: '新年祈祷 第1回' },
    { time: '13:00', title: '新年祈祷 第2回' },
    { time: '17:00', title: '授与所 受付終了' },
  ],
  theme: { enabled: true, title: '今年の抱負' },
  snsPostEnabled: false,
  legal: null,
  seo: null,
  chat: null,
});

const sitePage = {
  id: 'NIXir69CcdZEVq2TyJ3S',
  title: '高麗神社のご由緒',
  topImageUrl: 'https://example.com/frame-4.jpg',
  blocks: [
    { type: 'heading-text', level: 2, heading: '高麗王若光をお祀りする社', text: '本文1' },
    { type: 'heading-text', level: 2, heading: '出世開運の神様', text: '本文2' },
    { type: 'text', text: '本文3' },
  ],
  published: true,
  sortOrder: 0,
};

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as Response;
}

beforeEach(() => {
  vi.stubGlobal('fetch', async (path: string) => {
    const p = String(path);
    if (p.endsWith('/site-settings')) return jsonResponse({ siteEnabled: true, siteSettings: settings });
    if (p.endsWith('/site-pages')) return jsonResponse({ pages: [sitePage] });
    if (p.endsWith('/site/theme-posts')) return jsonResponse({ posts: [] });
    if (p.endsWith('/custom-domain')) return jsonResponse({ domain: null });
    if (p.endsWith('/chat/settings'))
      return jsonResponse({ chat: settings.chat, billingOptionEnabled: false });
    if (p.endsWith('/site-seo'))
      return jsonResponse({
        seo: settings.seo,
        defaults: { title: '自動タイトル', description: '自動説明', keywords: '自動' },
      });
    if (p.match(/\/api\/events\/[^/]+$/)) return jsonResponse({ event: { name: '飯能神社' } });
    return jsonResponse({});
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  // 効果と fetch の解決を待つ
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  return { container, root };
}

describe('site admin screens render', () => {
  it('サイト編集 (site/pages) renders with real-ish data', async () => {
    const { default: Page } = await import('./page');
    const { container } = await renderPage(React.createElement(Page));
    expect(container.textContent).toContain('高麗神社');
    // 主催者ページ欄（主催者名・紹介文・連絡先）が保存値で描画される
    expect(container.textContent).toContain('主催者ページ');
    const values = [...container.querySelectorAll('input, textarea')].map(
      (el) => (el as HTMLInputElement | HTMLTextAreaElement).value,
    );
    expect(values).toContain('森里神社');
    expect(values).toContain('森里の鎮守です。');
    expect(values).toContain('042-000-0000');
  });

  it('テーマカラーの浮動パネルが開閉でき、色が反映される', async () => {
    const { default: Page } = await import('./page');
    const { container } = await renderPage(React.createElement(Page));

    // 初期状態ではパネルは出ていない。要約欄には現在の色が出る。
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('#8e2a32');

    // プレビュー横の「テーマカラー」ボタンでパネルを開く。
    const toggle = [...container.querySelectorAll('button[aria-expanded]')].find(
      (b) => b.textContent?.includes('テーマカラー'),
    );
    expect(toggle).toBeDefined();
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('ホイールを回すと');

    // 名前付きプリセット（ワインレッド）を押すと色が変わる。
    const wine = [...dialog!.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('ワインレッド'),
    );
    expect(wine).toBeDefined();
    await act(async () => {
      wine!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(dialog!.textContent).toContain('#7a2233');

    // ヘッダーのドラッグで落ちない。jsdom は要素の寸法・位置が 0 で
    // 返るため、掴み位置 (10,10) から (30,50) へ動かすと、パネルは
    // 画面基準で (20,40) へ動く。縦方向にも動くことの確認を兼ねる
    // （以前のプレビュー欄内クランプでは、欄の高さ 0 に制限されて
    // top は 0 のままだった）。
    const header = dialog!.firstElementChild as HTMLElement;
    if (typeof header.setPointerCapture !== 'function') {
      (header as any).setPointerCapture = () => {};
    }
    await act(async () => {
      header.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }),
      );
      header.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 30, clientY: 50 }),
      );
      header.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    const moved = container.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(moved).not.toBeNull();
    expect(moved!.style.left).toBe('20px');
    expect(moved!.style.top).toBe('40px');

    // 閉じるボタンでパネルが消える。
    const close = dialog!.querySelector('button[aria-label="閉じる"]');
    expect(close).not.toBeNull();
    await act(async () => {
      close!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('テーマカラーのパネルを開いてもプレビューより下のセクションが描画され、パネルは画面内に収まる', async () => {
    const { default: Page } = await import('./page');
    const { container } = await renderPage(React.createElement(Page));

    const toggle = [...container.querySelectorAll('button[aria-expanded]')].find(
      (b) => b.textContent?.includes('テーマカラー'),
    );
    expect(toggle).toBeDefined();
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).not.toBeNull();

    // (a) パネルを開いた状態でも、プレビューより下のセクション
    // （説明ページ一覧・テーマカラー要約・トップ画像）が描画されている。
    expect(container.textContent).toContain('説明ページ');
    expect(container.textContent).toContain('トップ画像');
    expect(container.textContent).toContain('#8e2a32');

    // (b) ダイアログはプレビュー欄（iframe を含む section）の内側にある。
    const previewSection = dialog!.closest('section');
    expect(previewSection).not.toBeNull();
    expect(previewSection!.contains(dialog)).toBe(true);
    expect(previewSection!.querySelector('iframe')).not.toBeNull();

    // (c) パネルは画面（ビューポート）基準で浮き、高さは画面の
    // 高さを超えないよう制限され、はみ出す内容はパネル内側で
    // スクロールする（プレビュー欄には閉じ込めない）。
    expect(dialog!.style.position).toBe('fixed');
    expect(dialog!.style.maxHeight).toBe('calc(100dvh - 24px)');
    expect(dialog!.style.display).toBe('flex');
    expect(dialog!.style.flexDirection).toBe('column');
    const content = dialog!.lastElementChild as HTMLElement;
    expect(content.style.overflowY).toBe('auto');
  });

  it('「AIに伝える」で選んだ色が色リクエストとして保存され、伝えた色が表示される', async () => {
    // PUT は送られた設定一式をそのまま返し、送信内容を捕捉する
    let putBody: any = null;
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      const p = String(path);
      if (p.endsWith('/site-settings')) {
        if (init?.method === 'PUT') {
          putBody = JSON.parse(String(init.body));
          return jsonResponse({
            siteEnabled: true,
            siteSettings: putBody.siteSettings,
          });
        }
        return jsonResponse({ siteEnabled: true, siteSettings: settings });
      }
      if (p.endsWith('/site-pages')) return jsonResponse({ pages: [sitePage] });
      if (p.endsWith('/site/theme-posts')) return jsonResponse({ posts: [] });
      if (p.endsWith('/custom-domain')) return jsonResponse({ domain: null });
      if (p.endsWith('/chat/settings'))
        return jsonResponse({ chat: settings.chat, billingOptionEnabled: false });
      if (p.endsWith('/site-seo'))
        return jsonResponse({
          seo: settings.seo,
          defaults: { title: '自動タイトル', description: '自動説明', keywords: '自動' },
        });
      if (p.match(/\/api\/events\/[^/]+$/)) return jsonResponse({ event: { name: '飯能神社' } });
      return jsonResponse({});
    });

    const { default: Page } = await import('./page');
    const { container } = await renderPage(React.createElement(Page));

    const toggle = [...container.querySelectorAll('button[aria-expanded]')].find(
      (b) => b.textContent?.includes('テーマカラー'),
    );
    expect(toggle).toBeDefined();
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    // まだ伝えていないので「AIへ伝えた色」は出ていない
    expect(dialog!.textContent).not.toContain('AIへ伝えた色');

    const send = [...dialog!.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('AIに伝える'),
    );
    expect(send).toBeDefined();
    await act(async () => {
      send!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // 現在のテーマカラー（#8e2a32）が theme 宛の色リクエストとして保存された
    expect(putBody).not.toBeNull();
    expect(putBody.siteSettings.colorRequest.hex).toBe('#8e2a32');
    expect(putBody.siteSettings.colorRequest.area).toBe('theme');
    expect(
      Number.isNaN(Date.parse(putBody.siteSettings.colorRequest.updatedAt)),
    ).toBe(false);
    // パネルに伝えた色と完了の案内が出る
    expect(dialog!.textContent).toContain('AIへ伝えた色');
    expect(dialog!.textContent).toContain('#8e2a32');
    expect(dialog!.textContent).toContain('AIに伝えました');
  });

  it('特設サイト設定TOP (site) renders with real-ish data', async () => {
    const { default: Page } = await import('../page');
    const { container } = await renderPage(React.createElement(Page));
    expect(container.textContent).toContain('飯能神社');
  });
});
