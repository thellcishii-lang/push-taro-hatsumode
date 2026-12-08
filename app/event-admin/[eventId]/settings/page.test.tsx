// @vitest-environment jsdom
// イベント設定画面の「オプション」セクションの描画テスト。
// 契約状況（未契約／契約中）と申込リンクの設定有無で、バッジ・申込ボタン・
// 受付準備中・広告のオン/オフ切り替えが正しく出し分けられることを守る。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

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

vi.mock('@/lib/firebase-client', () => ({ auth: {}, storage: {} }));

vi.mock('firebase/storage', () => ({
  getDownloadURL: async () => 'https://example.com/pdf',
  ref: () => ({}),
  uploadBytes: async () => {},
}));

vi.mock('react-dropzone', () => ({
  useDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
    isDragActive: false,
  }),
}));

vi.mock('@/components/VisitorQr', () => ({ VisitorQr: () => null }));
vi.mock('@/components/CapWarningBanner', () => ({ CapWarningBanner: () => null }));
vi.mock('@/components/AdminShell', () => ({
  AdminShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../AdminNav', () => ({ AdminNav: () => null }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: 'event-1' }),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/event-admin/event-1/settings',
}));

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as Response;
}

let optionsPayload: Record<string, unknown> | null = null;

beforeEach(() => {
  optionsPayload = null;
  vi.stubGlobal('fetch', async (path: string) => {
    const p = String(path);
    if (p.endsWith('/info-pdfs')) return jsonResponse({ pdfs: [] });
    if (p.match(/\/api\/events\/[^/]+$/)) {
      return jsonResponse({
        event: {
          name: 'テスト神社',
          links: [],
          omikujiEnabled: true,
          newYearPushEnabled: true,
          gachaEnabled: false,
          gachaPrizes: [],
          adsEnabled: false,
          adsSlots: 5,
          adsPrice: null,
        },
        ...(optionsPayload ? { options: optionsPayload } : {}),
      });
    }
    return jsonResponse({});
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: Page } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Page));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  return { container, root };
}

describe('イベント設定のオプションセクション', () => {
  it('未契約・リンク未設定なら両オプションとも未契約バッジと受付準備中', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: null,
      adsPaymentLink: null,
    };
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    expect(text).toContain('集金オプション（出店者課金）');
    expect(text).toContain('広告オプション');
    const badges = [...container.querySelectorAll('span')].filter(
      (s) => s.textContent === '未契約',
    );
    expect(badges.length).toBe(2);
    expect(text.match(/受付準備中/g)?.length).toBe(2);
    // 申込リンクは出ない
    const applyLinks = [...container.querySelectorAll('a')].filter(
      (a) => a.textContent === '申し込む',
    );
    expect(applyLinks.length).toBe(0);
    // 広告設定には未契約の注意書きが出る
    expect(text).toContain('広告オプションが未契約のため');
    act(() => root.unmount());
  });

  it('未契約・リンク設定済みなら申込ボタンが各リンクを開く', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    };
    const { container, root } = await renderPage();
    const applyLinks = [...container.querySelectorAll('a')].filter(
      (a) => a.textContent === '申し込む',
    );
    expect(applyLinks.map((a) => a.getAttribute('href'))).toEqual([
      'https://square.link/billing',
      'https://square.link/ads',
    ]);
    expect(container.textContent).not.toContain('受付準備中');
    act(() => root.unmount());
  });

  it('契約中なら集金は課金画面への導線、広告はオン/オフ切り替えが出る', async () => {
    optionsPayload = {
      billingOptionEnabled: true,
      adsOptionEnabled: true,
      billingPaymentLink: null,
      adsPaymentLink: null,
    };
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    expect(text.match(/契約中/g)?.length).toBe(2);
    expect(text).not.toContain('未契約');
    expect(text).toContain('出店者課金が使えます。');
    const billingLink = [...container.querySelectorAll('a')].find(
      (a) => a.getAttribute('href') === '/event-admin/event-1/billing',
    );
    expect(billingLink).toBeDefined();
    // 広告のオン/オフ（チェックボックス）と保存ボタンが出る
    const checkboxes = [...container.querySelectorAll('input[type="checkbox"]')];
    expect(checkboxes.length).toBeGreaterThanOrEqual(2);
    expect(text).toContain('広告のオン/オフを保存');
    // 未契約の注意書きは出ない
    expect(text).not.toContain('広告オプションが未契約のため');
    act(() => root.unmount());
  });
});
