// @vitest-environment jsdom
// 参拝者トップの入口タイルのテスト。
// 2026-12-07 の E2E 指摘: 「特設サイトを見る」と「チャット」の入口は
// 縦積みの大きなボタンではなく、消込画面の入口と同じ2列タイルで
// 並べる。チャットタイルには未読バッジ（右上角）と SNS投稿・お題の
// チップを引き続き出す。片方だけのときはタイルが幅いっぱいになる。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

const fakeUser = {
  uid: 'visitor-uid-1',
  getIdToken: async () => 'fake-token',
};

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({
  auth: {},
  requestFCMToken: async () => null,
}));

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => {},
}));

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

// テストごとに差し替える公開イベントとチャット集計の応答
const fixture = vi.hoisted(() => ({
  siteEnabled: true,
  chatVisible: true,
  themeEnabled: true,
  snsEnabled: true,
  totalUnread: 0,
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  fixture.siteEnabled = true;
  fixture.chatVisible = true;
  fixture.themeEnabled = true;
  fixture.snsEnabled = true;
  fixture.totalUnread = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('info-pdfs')) return jsonResponse({ pdfs: [] });
      if (url.includes('schedule/public')) return jsonResponse({ entries: [] });
      if (url.includes('coupons/public')) return jsonResponse({ coupons: [] });
      if (url.includes('/public')) {
        return jsonResponse({
          event: {
            name: 'テスト神社',
            startDate: '2026-12-04',
            endDate: '2027-01-10',
            status: 'live',
            resetMode: 'full-daily',
            defaultLocale: 'ja',
            admissionQrEnabled: false,
            omikujiEnabled: false,
            gachaEnabled: false,
            siteEnabled: fixture.siteEnabled,
            siteTheme: { enabled: fixture.themeEnabled, title: '今年の抱負' },
            siteChat: { visible: fixture.chatVisible },
          },
        });
      }
      if (url.includes('registration-status')) {
        return jsonResponse({ registered: true, memberId: 'member-1' });
      }
      if (url.includes('/chat')) {
        return jsonResponse({
          totalUnread: fixture.totalUnread,
          social: { enabled: fixture.snsEnabled },
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: EventVisitorPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<EventVisitorPage />);
  });
  // 公開情報 → 登録状態 → チャット集計の順に非同期で読み込まれるため、
  // 数回フラッシュして描画を落ち着かせる
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return { container, root };
}

function tileRow(container: HTMLElement) {
  const siteTile = Array.from(container.querySelectorAll('button, a')).find(
    (el) => el.textContent?.includes('特設サイトを見る'),
  );
  return siteTile?.parentElement ?? null;
}

describe('参拝者トップの入口タイル', () => {
  it('特設サイトとチャットが2列タイルで並び、チャットにバッジとチップが出る', async () => {
    fixture.totalUnread = 3;
    const { container, root } = await renderPage();

    const row = tileRow(container);
    expect(row).not.toBeNull();
    expect(row!.style.display).toBe('grid');
    expect(row!.style.gridTemplateColumns).toBe('1fr 1fr');

    const siteTile = Array.from(row!.children).find((el) =>
      el.textContent?.includes('特設サイトを見る'),
    ) as HTMLElement;
    expect(siteTile).toBeTruthy();
    // タイルは角丸の四角（消込画面の入口タイルと同じ見た目）
    expect(siteTile.style.borderRadius).toBe('16px');

    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    expect(chatTile.parentElement).toBe(row);
    expect(chatTile.textContent).toContain('チャット');
    // 未読バッジはタイルの右上角に出る
    const badge = Array.from(chatTile.querySelectorAll('span')).find(
      (el) => el.textContent === '3',
    );
    expect(badge).toBeTruthy();
    expect(badge!.style.position).toBe('absolute');
    // SNS投稿・お題のチップがタイルの中に出る
    expect(chatTile.textContent).toContain('SNS投稿');
    expect(chatTile.textContent).toContain('お題');

    await act(async () => root.unmount());
  });

  it('特設サイトが無効ならチャットタイルだけが幅いっぱいになる', async () => {
    fixture.siteEnabled = false;
    const { container, root } = await renderPage();

    expect(container.textContent).not.toContain('特設サイトを見る');
    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    const row = chatTile.parentElement as HTMLElement;
    expect(row.style.display).toBe('grid');
    expect(row.style.gridTemplateColumns).toBe('1fr');

    await act(async () => root.unmount());
  });

  it('SNS・お題が無効で未読も無ければ、チップもバッジも出ない', async () => {
    fixture.snsEnabled = false;
    fixture.themeEnabled = false;
    fixture.totalUnread = 0;
    const { container, root } = await renderPage();

    const chatTile = container.querySelector(
      `a[href="/e/${EVENT_ID}/chat"]`,
    ) as HTMLElement;
    expect(chatTile).not.toBeNull();
    expect(chatTile.textContent).toContain('チャット');
    expect(chatTile.textContent).not.toContain('SNS投稿');
    expect(chatTile.textContent).not.toContain('お題');

    await act(async () => root.unmount());
  });
});
