// @vitest-environment jsdom
// 参拝者トップ画面（app/e/[eventId]/page.tsx）のテスト。
// 次の2つの E2E 対応（2026-12-07）を合わせて確認する:
// A. 登録完了表示（PR #85）:
//    1. 「登録が完了しました」に付く登録情報の扱いの説明は、常時表示せず
//       ボタンで開いたときだけ出す。
//    2. リセット・消去の説明は1か所に統一し、主催者のリセット設定
//       （full-daily / keep-phones / none）に連動した文言だけを出す。
//    3. 登録まわりの文言から電話番号への言及を無くす（端末認証のみで
//       電話番号は集めていないため）。
// B. 入口タイル（PR #86）:
//    「特設サイトを見る」と「チャット」の入口は縦積みの大きなボタン
//    ではなく、消込画面の入口と同じ2列タイルで並べる。チャットタイル
//    には未読バッジ（右上角）と SNS投稿・お題のチップを引き続き出す。
//    片方だけのときはタイルが幅いっぱいになる。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UI_TEXT } from '@/lib/ui-text';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

// テストごとにイベントのリセット設定を差し替えるための共有ホルダ
const eventState = vi.hoisted(() => ({
  resetMode: 'full-daily' as 'full-daily' | 'keep-phones' | 'none',
}));

// テストごとに差し替える公開イベントとチャット集計の応答
const fixture = vi.hoisted(() => ({
  siteEnabled: true,
  chatVisible: true,
  themeEnabled: true,
  snsEnabled: true,
  totalUnread: 0,
}));

const fakeUser = {
  uid: 'visitor-uid-1',
  getIdToken: async () => 'test-token',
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
  ensureVisitorUser: async () => fakeUser,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

vi.mock('@/components/OmikujiSection', () => ({
  OmikujiSection: () => null,
}));
vi.mock('@/components/GachaSection', () => ({
  GachaSection: () => null,
}));
vi.mock('@/components/NewYearSheepGreeting', () => ({
  NewYearSheepGreeting: () => null,
}));
vi.mock('@/components/VisitorSchedule', () => ({
  VisitorSchedule: () => null,
}));
vi.mock('@/components/SiteViewer', () => ({
  SiteViewer: () => null,
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => null,
}));
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    async start() {}
    async stop() {}
    async clear() {}
  },
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  eventState.resetMode = 'full-daily';
  fixture.siteEnabled = true;
  fixture.chatVisible = true;
  fixture.themeEnabled = true;
  fixture.snsEnabled = true;
  fixture.totalUnread = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/registration-status')) {
        return jsonResponse({ registered: true, memberId: 'member-1' });
      }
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
            resetMode: eventState.resetMode,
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
  const { default: VisitorTopPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<VisitorTopPage />);
  });
  // イベント取得 → 登録状態確認 → 完了フェーズ／チャット集計まで
  // 非同期に進めるため、数回フラッシュして描画を落ち着かせる
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return { container, root };
}

function findToggle(container: HTMLElement): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const toggle = buttons.find((b) =>
    (b.textContent ?? '').includes('登録情報の扱いについて'),
  );
  expect(toggle, '開閉ボタンがある').toBeTruthy();
  return toggle as HTMLButtonElement;
}

async function openInfo(container: HTMLElement) {
  const toggle = findToggle(container);
  await act(async () => {
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('参拝者登録画面の完了表示', () => {
  it('full-daily: 説明はボタンで開くまで出ず、開くと毎日の消去文言だけが出る', async () => {
    eventState.resetMode = 'full-daily';
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('登録が完了しました');
    // 閉じている間は消去の説明は出ない
    expect(container.textContent).not.toContain('登録情報は毎日すべて消去されます');
    // 重複していた設定無関係の毎日リセット説明は、開いても出ない
    expect(container.textContent).not.toContain('通知登録は毎日リセットされます');
    await openInfo(container);
    expect(container.textContent).toContain('登録情報は毎日すべて消去されます');
    expect(container.textContent).not.toContain('通知登録は毎日リセットされます');
    expect(container.textContent).not.toContain('電話番号');
    await act(async () => root.unmount());
  });

  it('keep-phones: 開くと保持の文言が出て、毎日の消去文言は出ない', async () => {
    eventState.resetMode = 'keep-phones';
    const { container, root } = await renderPage();
    await openInfo(container);
    expect(container.textContent).toContain('会期中保持され');
    expect(container.textContent).not.toContain('登録情報は毎日すべて消去されます');
    expect(container.textContent).not.toContain('電話番号');
    await act(async () => root.unmount());
  });

  it('none: 開くと保持の文言が出て、消去の主張は出ない', async () => {
    eventState.resetMode = 'none';
    const { container, root } = await renderPage();
    await openInfo(container);
    expect(container.textContent).toContain(
      '登録情報はイベント期間中そのまま保持されます',
    );
    expect(container.textContent).not.toContain('消去');
    await act(async () => root.unmount());
  });
});

describe('登録まわりの文言に電話番号への言及が無い', () => {
  const registrationKeys = [
    'registerIntro',
    'doneTitle',
    'doneInfoToggle',
    'keepPhonesNote',
    'fullDailyNote',
    'noResetNote',
  ] as const;
  const phonePatterns = [/電話番号/, /电话号码/, /전화번호/, /phone/i];

  it('登録画面で使うキーの全言語に電話番号の文言が無い', () => {
    for (const key of registrationKeys) {
      const entry = UI_TEXT[key] as Record<string, string>;
      for (const [locale, text] of Object.entries(entry)) {
        for (const pattern of phonePatterns) {
          expect(text, `${key}.${locale}`).not.toMatch(pattern);
        }
      }
    }
  });

  it('削除した dailyResetNote キーは辞書に残っていない', () => {
    expect(UI_TEXT).not.toHaveProperty('dailyResetNote');
  });
});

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
