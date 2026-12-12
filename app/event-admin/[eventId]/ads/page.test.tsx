// @vitest-environment jsdom
// 広告管理画面の描画テスト。
// 広告主一覧は既定で先頭2社だけ表示し、残りはアコーディオン（残りN社を
// 表示／閉じる）に畳むこと、2社以下では開閉ボタンが出ないことを守る。
// あわせて広告設定（2026-12-11に参拝者画面設定から移設）: オン/オフの
// スイッチ、オフ時は掲載枠数・料金が編集不可、保存でPATCHすること、
// 広告オプション未契約時は申込ブロックが出ることを守る。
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
let adsOptionEnabled = true;
let eventAdsEnabled = true;
/** PATCH /api/events/{id} の送信内容の記録。 */
let patchCalls: Array<Record<string, unknown>> = [];
/** パスワード再発行POSTの送信先の記録。 */
let passwordCalls: string[] = [];
let exhibitorCalls: Array<{ method: string; body: Record<string, unknown> }> = [];

beforeEach(() => {
  advertiserCount = 3;
  adsOptionEnabled = true;
  eventAdsEnabled = true;
  patchCalls = [];
  passwordCalls = [];
  exhibitorCalls = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const p = String(path);
    if (p.endsWith('/password')) {
      passwordCalls.push(p);
      return jsonResponse({ ok: true, mailSent: true });
    }
    if (p.endsWith('/ads')) {
      return jsonResponse({
        ads: [],
        advertisers: Array.from({ length: advertiserCount }, (_, i) => ({
          exhibitorId: `adv-${i + 1}`,
          name: `広告主${i + 1}`,
          email: `adv${i + 1}@example.com`,
          hasAccessCode: true,
          imageUrl: null,
          introSections: [],
          company: { overview: '', address: '', url: '', email: '', phone: '' },
          adStatus: 'none',
          loginEnabled: true,
          placement: null,
        })),
        applications: [],
        adsApplicationEnabled: false,
        adsEnabled: eventAdsEnabled,
        adsOptionEnabled,
        adsPrice: null,
      });
    }
    if (p.endsWith('/exhibitors') && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
      exhibitorCalls.push({ method: init.method, body: JSON.parse(String(init?.body ?? '{}')) });
      return jsonResponse({ ok: true });
    }
    if (init?.method === 'PATCH') {
      patchCalls.push(JSON.parse(String(init?.body ?? '{}')));
      return jsonResponse({ success: true });
    }
    return jsonResponse({
      event: {
        name: 'テスト神社',
        adsEnabled: eventAdsEnabled,
        adsSlots: 5,
        adsPrice: null,
      },
      options: {
        billingOptionEnabled: false,
        adsOptionEnabled,
        billingPaymentLink: null,
        adsPaymentLink: 'https://square.link/ads',
      },
    });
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

describe('広告設定（広告管理へ移設）', () => {
  function settingsInputs(container: HTMLElement) {
    const numberInputs = [
      ...container.querySelectorAll('input[type="number"]'),
    ] as HTMLInputElement[];
    expect(numberInputs.length).toBe(2);
    return { slots: numberInputs[0], price: numberInputs[1] };
  }

  it('オンなら掲載枠数・料金が編集でき、保存ボタンは「広告設定を保存」', async () => {
    const { container, root } = await renderPage();
    const headings = [...container.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).toContain('広告設定');
    const sw = container.querySelector(
      'button[role="switch"]',
    ) as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('オン');
    const { slots, price } = settingsInputs(container);
    expect(slots.disabled).toBe(false);
    expect(price.disabled).toBe(false);
    const saveButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '広告設定を保存',
    );
    expect(saveButton).toBeTruthy();
    await act(async () => root.unmount());
  });

  it('オフにすると掲載枠数・料金が編集不可になり、保存でオフが送られる', async () => {
    const { container, root } = await renderPage();
    const sw = container.querySelector(
      'button[role="switch"]',
    ) as HTMLButtonElement;
    await act(async () => {
      sw.click();
    });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(container.textContent).toContain('オフ');
    const { slots, price } = settingsInputs(container);
    expect(slots.disabled).toBe(true);
    expect(price.disabled).toBe(true);
    const saveButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '広告設定を保存',
    );
    await act(async () => {
      saveButton!.click();
    });
    await act(async () => {});
    expect(patchCalls).toContainEqual({
      adsEnabled: false,
      adsSlots: 5,
      adsPrice: null,
    });
    expect(container.textContent).toContain(
      '広告設定を保存しました（広告はオフです）',
    );
    await act(async () => root.unmount());
  });

  it('保存済みがオフなら最初から下の設定は編集不可', async () => {
    eventAdsEnabled = false;
    const { container, root } = await renderPage();
    const sw = container.querySelector(
      'button[role="switch"]',
    ) as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    const { slots, price } = settingsInputs(container);
    expect(slots.disabled).toBe(true);
    expect(price.disabled).toBe(true);
    await act(async () => root.unmount());
  });

  it('広告オプション未契約なら申込ブロックが出て、広告設定は出ない', async () => {
    adsOptionEnabled = false;
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    expect(text).toContain('広告オプション');
    expect(text).toContain('未契約');
    const applyButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '申し込む',
    );
    expect(applyButtons.length).toBe(1);
    const headings = [...container.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).not.toContain('広告設定');
    await act(async () => root.unmount());
  });
});

describe('広告主のメール表示とパスワード再発行', () => {
  it('追加フォームのメール欄は「ログイン用メールアドレス」で消込と書かない', async () => {
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('ログイン用メールアドレス');
    expect(container.textContent).not.toContain('消込ログイン用メールアドレス');
    await act(async () => root.unmount());
  });

  it('広告主ごとに再発行ボタンがあり、押すと再発行APIを呼ぶ', async () => {
    advertiserCount = 2;
    const confirmSpy = vi
      .spyOn(window, 'confirm')
      .mockReturnValue(true);
    const { container, root } = await renderPage();
    const buttons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'パスワード再発行',
    );
    expect(buttons.length).toBe(2);
    await act(async () => {
      buttons[0].click();
    });
    await act(async () => {});
    expect(confirmSpy).toHaveBeenCalledWith(
      'この広告主のパスワードを再発行しますか？今までのパスワードは使えなくなります。',
    );
    expect(passwordCalls).toEqual([
      '/api/events/event-1/exhibitors/adv-1/password',
    ]);
    expect(container.textContent).toContain(
      'パスワードを再発行し、メールで送信しました',
    );
    confirmSpy.mockRestore();
    await act(async () => root.unmount());
  });
});

describe('広告主一覧の行（出店者一覧と同じ形）', () => {
  it('名前＋メール、パスワード発行済みバッジ、4つの操作ボタンが出る', async () => {
    advertiserCount = 1;
    const { container, root } = await renderPage();
    const text = container.textContent ?? '';
    expect(text).toContain('広告主1');
    expect(text).toContain('adv1@example.com');
    expect(text).toContain('パスワード発行済み');
    const link = [...container.querySelectorAll('a')].find(
      (a) => a.textContent?.trim() === 'ページを見る',
    );
    expect(link?.getAttribute('href')).toBe('/e/event-1/advertisers/adv-1');
    for (const label of ['パスワード再発行', '編集', '削除']) {
      const btn = [...container.querySelectorAll('button')].filter(
        (b) => b.textContent?.trim() === label,
      );
      expect(btn.length).toBe(1);
    }
    await act(async () => root.unmount());
  });

  it('編集を開いて保存すると広告主としてPATCHする', async () => {
    advertiserCount = 1;
    const { container, root } = await renderPage();
    const edit = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '編集',
    );
    await act(async () => {
      edit!.click();
    });
    expect(container.textContent).toContain('会社情報');
    const save = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '保存する',
    );
    await act(async () => {
      save!.click();
    });
    await act(async () => {});
    expect(exhibitorCalls).toEqual([
      {
        method: 'PATCH',
        body: expect.objectContaining({
          exhibitorId: 'adv-1',
          name: '広告主1',
          email: 'adv1@example.com',
          kind: 'advertiser',
        }),
      },
    ]);
    expect(container.textContent).toContain('広告主の情報を更新しました');
    await act(async () => root.unmount());
  });

  it('削除は確認してからDELETEする', async () => {
    advertiserCount = 1;
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { container, root } = await renderPage();
    const del = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '削除',
    );
    await act(async () => {
      del!.click();
    });
    await act(async () => {});
    expect(confirmSpy).toHaveBeenCalledWith(
      '広告主「広告主1」を削除しますか？クーポン・店舗課金・広告の記録がある広告主は削除できません。',
    );
    expect(exhibitorCalls).toEqual([
      { method: 'DELETE', body: { exhibitorId: 'adv-1' } },
    ]);
    expect(container.textContent).toContain('広告主を削除しました');
    confirmSpy.mockRestore();
    await act(async () => root.unmount());
  });
});
