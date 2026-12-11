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

function errorResponse(status: number, data: unknown) {
  return {
    ok: false,
    status,
    json: async () => data,
  } as Response;
}

let optionsPayload: Record<string, unknown> | null = null;
/** 申込API（POST /options/apply）の戻り。null なら成功扱い。 */
let applyFailure: { status: number; error: string } | null = null;
let applyCalls: Array<Record<string, unknown>> = [];
/** イベントのホーム画面アイコン URL（未設定は null）。 */
let eventAppIconUrl: string | null = null;
/** イベントの参拝者トップ表示名（未設定は null）。 */
let eventBandDisplayName: string | null = null;
/** PATCH /api/events/{id} の送信内容の記録。 */
let patchCalls: Array<Record<string, unknown>> = [];

beforeEach(() => {
  optionsPayload = null;
  applyFailure = null;
  applyCalls = [];
  eventAppIconUrl = null;
  eventBandDisplayName = null;
  patchCalls = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const p = String(path);
    if (p.endsWith('/info-pdfs')) return jsonResponse({ pdfs: [] });
    if (p.endsWith('/options/apply')) {
      applyCalls.push(JSON.parse(String(init?.body ?? '{}')));
      if (applyFailure) {
        return errorResponse(applyFailure.status, { error: applyFailure.error });
      }
      return jsonResponse({
        success: true,
        intentId: 'intent-1',
        paymentUrl: 'https://square.link/pay?mock=1',
      });
    }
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

  it('未契約・リンク設定済みなら申込ボタンが出る（生リンクのアンカーは出ない）', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    };
    const { container, root } = await renderPage();
    const applyButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '申し込む',
    );
    expect(applyButtons.length).toBe(2);
    // 決済リンクそのものは画面に埋め込まない（申込API経由で開く）
    const rawLinks = [...container.querySelectorAll('a')].filter((a) =>
      (a.getAttribute('href') ?? '').includes('square.link'),
    );
    expect(rawLinks.length).toBe(0);
    expect(container.textContent).not.toContain('受付準備中');
    act(() => root.unmount());
  });

  it('申込ボタンを押すと確認画面が出て、確認してから申込APIを呼び、決済URLへ遷移させる', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    };
    const fakeWin = { location: { href: '' }, close: vi.fn(), opener: null as unknown };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakeWin as unknown as Window);
    const { container, root } = await renderPage();
    const applyButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '申し込む',
    );
    await act(async () => {
      applyButtons[0].click();
    });
    // まず確認画面が出るだけで、申込APIも空タブもまだ動かない
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog, '申込確認画面が出る').toBeTruthy();
    expect(dialog!.textContent).toContain('申し込みの確認');
    expect(dialog!.textContent).toContain('集金オプション（出店者課金）');
    expect(dialog!.textContent).toContain('¥17,380（税込）');
    // 条件（期間・返金・同意みなし）も確認画面に出る。広告の継続課金は出ない
    expect(dialog!.textContent).toContain('現在の初詣契約期間');
    expect(dialog!.textContent).toContain('申込後の返金はできません');
    expect(dialog!.textContent).toContain('条件に同意したものとみなします');
    expect(dialog!.textContent).not.toContain('月額¥15,800');
    expect(applyCalls).toEqual([]);
    expect(openSpy).not.toHaveBeenCalled();
    const confirmButton = [...dialog!.querySelectorAll('button')].find(
      (b) => b.textContent === '申し込む',
    );
    expect(confirmButton, '確認画面の申し込むボタンがある').toBeTruthy();
    await act(async () => {
      confirmButton!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    // 確認画面は閉じ、申込は1回だけ
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // ポップアップブロック回避: クリックと同期して空タブを開く
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    // 集金オプションの申込APIが呼ばれ、返った決済URLをそのタブで開く
    expect(applyCalls).toEqual([{ kind: 'billing' }]);
    expect(fakeWin.location.href).toBe('https://square.link/pay?mock=1');
    expect(fakeWin.close).not.toHaveBeenCalled();
    openSpy.mockRestore();
    act(() => root.unmount());
  });

  it('申込APIが失敗したら空タブを閉じてエラーを表示する', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    };
    applyFailure = {
      status: 503,
      error: '現在、課金オプションの受付を準備中です。恐れ入りますが、しばらくお待ちください。',
    };
    const fakeWin = { location: { href: '' }, close: vi.fn(), opener: null as unknown };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakeWin as unknown as Window);
    const { container, root } = await renderPage();
    const applyButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '申し込む',
    );
    await act(async () => {
      applyButtons[0].click();
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog, '申込確認画面が出る').toBeTruthy();
    const confirmButton = [...dialog!.querySelectorAll('button')].find(
      (b) => b.textContent === '申し込む',
    );
    await act(async () => {
      confirmButton!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fakeWin.close).toHaveBeenCalled();
    expect(fakeWin.location.href).toBe('');
    expect(container.textContent).toContain('受付を準備中です');
    openSpy.mockRestore();
    act(() => root.unmount());
  });

  it('確認画面でキャンセルすると申込APIを呼ばず、確認画面が閉じる', async () => {
    optionsPayload = {
      billingOptionEnabled: false,
      adsOptionEnabled: false,
      billingPaymentLink: 'https://square.link/billing',
      adsPaymentLink: 'https://square.link/ads',
    };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const { container, root } = await renderPage();
    const applyButtons = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === '申し込む',
    );
    // 広告オプション側（2つ目）で確認画面を開く
    await act(async () => {
      applyButtons[1].click();
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog, '申込確認画面が出る').toBeTruthy();
    expect(dialog!.textContent).toContain('広告オプション');
    expect(dialog!.textContent).toContain('¥17,380（税込）');
    // 広告は1月30日を過ぎた継続で月額がかかる条件も申し込み前に出る
    expect(dialog!.textContent).toContain('1月30日を過ぎて継続する場合');
    expect(dialog!.textContent).toContain('月額¥15,800（税別）');
    expect(dialog!.textContent).toContain('申込後の返金はできません');
    const cancelButton = [...dialog!.querySelectorAll('button')].find(
      (b) => b.textContent === 'キャンセル',
    );
    expect(cancelButton, 'キャンセルボタンがある').toBeTruthy();
    await act(async () => {
      cancelButton!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // キャンセルでは申込も空タブも一切起きない
    expect(applyCalls).toEqual([]);
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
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

  it('広告・おみくじ・ガチャは独立した見出しのセクションに分かれ、広告スイッチは状態文字で読める', async () => {
    optionsPayload = {
      billingOptionEnabled: true,
      adsOptionEnabled: true,
      billingPaymentLink: null,
      adsPaymentLink: null,
    };
    const { container, root } = await renderPage();
    const headings = [...container.querySelectorAll('h2')].map(
      (h) => h.textContent,
    );
    expect(headings).toContain('広告設定');
    expect(headings).toContain('おみくじ設定');
    expect(headings).toContain('ガチャ設定');
    expect(headings).not.toContain('おみくじ・ガチャ');
    // 保存済み状態（adsEnabled: false）がスイッチと「オフ」文字で読める
    const switches = [
      ...container.querySelectorAll('button[role="switch"]'),
    ] as HTMLButtonElement[];
    expect(switches.length).toBe(2);
    for (const sw of switches) {
      expect(sw.getAttribute('aria-checked')).toBe('false');
    }
    expect(container.textContent).toContain('オフ');
    // 押すと両方のスイッチがオン表示にそろう（状態は1つ）
    await act(async () => {
      switches[0].click();
    });
    for (const sw of switches) {
      expect(sw.getAttribute('aria-checked')).toBe('true');
    }
    expect(container.textContent).toContain('オン');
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
