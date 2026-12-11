// @vitest-environment jsdom
// 参拝者画面設定の描画テスト。
// オプション欄と広告設定はここには置かない（2026-12-11、広告は広告管理、
// 集金は課金管理へ移設）こと、おみくじ設定とガチャ設定は分けたままで
// 保存ボタンは両方「設定を保存」であることを守る。オプション申込の流れは
// components/OptionApplyBlock.test.tsx が守る。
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

function errorResponse(status: number, data: unknown) {
  return {
    ok: false,
    status,
    json: async () => data,
  } as Response;
}

/** イベントのホーム画面アイコン URL（未設定は null）。 */
let eventAppIconUrl: string | null = null;
/** イベントの参拝者トップ表示名（未設定は null）。 */
let eventBandDisplayName: string | null = null;
/** PATCH /api/events/{id} の送信内容の記録。 */
let patchCalls: Array<Record<string, unknown>> = [];

beforeEach(() => {
  eventAppIconUrl = null;
  eventBandDisplayName = null;
  patchCalls = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const p = String(path);
    if (p.endsWith('/info-pdfs')) return jsonResponse({ pdfs: [] });
    if (p.match(/\/api\/events\/[^/]+$/)) {
      if (init?.method === 'PATCH') {
        patchCalls.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ success: true });
      }
      return jsonResponse({
        event: {
          name: 'テスト神社',
          links: [],
          appIconUrl: eventAppIconUrl,
          bandDisplayName: eventBandDisplayName,
          omikujiEnabled: true,
          newYearPushEnabled: true,
          gachaEnabled: false,
          gachaPrizes: [],
          adsEnabled: false,
          adsSlots: 5,
          adsPrice: null,
        },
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

describe('参拝者画面設定のセクション構成', () => {
  it('オプション欄と広告設定は出ない（広告管理・課金管理へ移設）', async () => {
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    const headings = [...container.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).not.toContain('オプション');
    expect(headings).not.toContain('広告設定');
    expect(text).not.toContain('課金オプション（出店者課金）');
    expect(text).not.toContain('広告オプション');
    expect(text).not.toContain('申し込む');
    expect(text).not.toContain('広告を受け付ける');
    expect(
      container.querySelectorAll('button[role="switch"]').length,
    ).toBe(0);
    act(() => root.unmount());
  });

  it('おみくじ設定とガチャ設定は分かれていて、保存ボタンは両方「設定を保存」', async () => {
    const { container, root } = await renderPage();
    const headings = [...container.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).toContain('おみくじ設定');
    expect(headings).toContain('ガチャ設定');
    const text = container.textContent ?? '';
    expect(text).toContain('おみくじを使う');
    expect(text).toContain('ガチャを使う');
    expect(text).not.toContain('おみくじ・ガチャ設定を保存');
    const saveButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '設定を保存',
    );
    expect(saveButtons.length).toBe(2);
    act(() => root.unmount());
  });

  it('保存ボタンでおみくじ・年始プッシュ・ガチャをまとめて保存する', async () => {
    const { container, root } = await renderPage();
    const saveButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '設定を保存',
    );
    expect(saveButton).toBeTruthy();
    await act(async () => {
      saveButton!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(patchCalls).toContainEqual({
      omikujiEnabled: true,
      newYearPushEnabled: true,
      gachaEnabled: false,
      gachaPrizes: [],
    });
    expect(container.textContent).toContain('おみくじ・ガチャ設定を保存しました');
    act(() => root.unmount());
  });
});

describe('イベント設定のホーム画面アイコンセクション', () => {
  it('未設定なら既定アイコンのプレビューと画像を選ぶボタンが出て、既定に戻すは出ない', async () => {
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    expect(text).toContain('ホーム画面アイコン');
    const preview = [...container.querySelectorAll('img')].find((img) =>
      (img.getAttribute('src') ?? '').endsWith('/icon-512x512.png'),
    );
    expect(preview).toBeDefined();
    const selectButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '画像を選ぶ',
    );
    expect(selectButtons.length).toBe(1);
    expect(text).not.toContain('既定に戻す');
    act(() => root.unmount());
  });

  it('設定済みならその画像がプレビューに出て、既定に戻すボタンが出る', async () => {
    eventAppIconUrl = 'https://example.com/custom-icon.png';
    const { container, root } = await renderPage();
    const preview = [...container.querySelectorAll('img')].find(
      (img) => img.getAttribute('src') === 'https://example.com/custom-icon.png',
    );
    expect(preview).toBeDefined();
    const removeButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '既定に戻す',
    );
    expect(removeButtons.length).toBe(1);
    act(() => root.unmount());
  });
});

describe('参拝者トップの表示名', () => {
  function displayNameInput(container: HTMLElement) {
    const heading = [...container.querySelectorAll('h2')].find(
      (h) => h.textContent === '参拝者トップの表示名',
    );
    expect(heading, '表示名の見出しがある').toBeTruthy();
    const section = heading!.closest('section');
    const input = section!.querySelector('input[type="text"]');
    expect(input, '表示名の入力欄がある').toBeTruthy();
    return input as HTMLInputElement;
  }

  it('未設定なら入力欄の初期値はイベント名', async () => {
    eventBandDisplayName = null;
    const { container, root } = await renderPage();
    expect(displayNameInput(container).value).toBe('テスト神社');
    act(() => root.unmount());
  });

  it('設定済みなら入力欄にその表示名が出る', async () => {
    eventBandDisplayName = '森里神社';
    const { container, root } = await renderPage();
    expect(displayNameInput(container).value).toBe('森里神社');
    act(() => root.unmount());
  });

  it('書き換えて「変更する」を押すと PATCH で保存され、完了メッセージが出る', async () => {
    const { container, root } = await renderPage();
    const input = displayNameInput(container);
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, '高麗神社');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '変更する',
    );
    expect(button, '変更するボタンがある').toBeTruthy();
    await act(async () => {
      button!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(patchCalls).toContainEqual({ bandDisplayName: '高麗神社' });
    expect(container.textContent).toContain('表示名を変更しました');
    act(() => root.unmount());
  });
});
