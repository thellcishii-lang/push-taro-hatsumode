// @vitest-environment jsdom
// 広告管理画面の広告主一覧の描画テスト。
// 既定は先頭2社だけ表示し、残りはアコーディオン（残りN社を表示／閉じる）
// に畳むこと、2社以下では開閉ボタンが出ないことを守る。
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
vi.mock('@/components/CapWarningBanner', () => ({ CapWarningBanner: () => null }));
vi.mock('@/components/AdminShell', () => ({
  AdminShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../AdminNav', () => ({ AdminNav: () => null }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: 'event-1' }),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/event-admin/event-1/ads',
}));

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as Response;
}

let advertiserCount = 3;

beforeEach(() => {
  advertiserCount = 3;
  vi.stubGlobal('fetch', async (path: string) => {
    const p = String(path);
    if (p.endsWith('/ads')) {
      return jsonResponse({
        ads: [],
        advertisers: Array.from({ length: advertiserCount }, (_, i) => ({
          exhibitorId: `adv-${i + 1}`,
          name: `広告主${i + 1}`,
          email: `adv${i + 1}@example.com`,
          adStatus: 'none',
          loginEnabled: true,
          placement: null,
        })),
        applications: [],
        adsApplicationEnabled: false,
        adsEnabled: true,
        adsOptionEnabled: true,
        adsPrice: null,
      });
    }
    return jsonResponse({ event: { name: 'テスト神社' } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: AdsPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AdsPage />);
  });
  // 読み込み（fetch）の完了を待つ。
  await act(async () => {});
  return { container, root };
}

describe('広告主一覧のアコーディオン', () => {
  it('3社いると先頭2社だけ表示し、残りは開閉ボタンで出す', async () => {
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('広告主1');
    expect(container.textContent).toContain('広告主2');
    expect(container.textContent).not.toContain('広告主3');

    const toggle = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('残り 1 社を表示'),
    );
    expect(toggle).toBeTruthy();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('広告主3');
    const close = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '閉じる',
    );
    expect(close).toBeTruthy();
    expect(close?.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      close?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).not.toContain('広告主3');
    await act(async () => root.unmount());
  });

  it('2社以下では開閉ボタンが出ない', async () => {
    advertiserCount = 2;
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('広告主1');
    expect(container.textContent).toContain('広告主2');
    expect(container.textContent).not.toContain('残り');
    await act(async () => root.unmount());
  });
});
