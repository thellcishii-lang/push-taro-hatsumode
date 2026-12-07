// @vitest-environment jsdom
// 参拝者登録画面（完了表示）のテスト。
// 2026-12-07 の E2E 指摘で直した3点を確認する:
// 1. 「登録が完了しました」に付く登録情報の扱いの説明は、常時表示せず
//    ボタンで開いたときだけ出す。
// 2. リセット・消去の説明は1か所に統一し、主催者のリセット設定
//    （full-daily / keep-phones / none）に連動した文言だけを出す。
//    以前は dailyResetNote（毎日リセットの説明）が設定と無関係に
//    常時表示され、設定連動の注記と重複していた。
// 3. 登録まわりの文言から電話番号への言及を無くす（端末認証のみで
//    電話番号は集めていないため）。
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

const fakeUser = { getIdToken: async () => 'test-token' };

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
  Html5Qrcode: class {},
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/registration-status')) {
        return jsonResponse({ registered: true, memberId: 'member-1' });
      }
      if (url.endsWith('/public')) {
        return jsonResponse({
          event: {
            name: 'テスト神社',
            startDate: '2026-12-04',
            endDate: '2027-01-10',
            status: 'live',
            resetMode: eventState.resetMode,
            defaultLocale: 'ja',
            admissionQrEnabled: false,
          },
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
  // イベント取得 → 登録状態確認 → 完了フェーズ、まで非同期に進める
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
