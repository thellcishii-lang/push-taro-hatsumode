// @vitest-environment jsdom
// オプション申込ブロックの描画・申込フローのテスト。
// 未契約バッジと申込ボタン／受付準備中の出し分け、確認画面を経てから
// 申込APIを呼ぶこと、キャンセル・失敗時の挙動を守る。
// （以前は参拝者画面設定の「オプション」欄のテストだった。2026-12-11に
// 広告は広告管理、集金は課金管理へ移設し、部品として切り出した。）
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OptionApplyBlock, type OptionApplyKind } from './OptionApplyBlock';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const fakeUser = {
  email: 'info@push-taro.com',
  getIdToken: async () => 'fake-token',
} as any;

function jsonResponse(data: unknown) {
  return { ok: true, status: 200, json: async () => data } as Response;
}

function errorResponse(status: number, data: unknown) {
  return { ok: false, status, json: async () => data } as Response;
}

/** 申込API（POST /options/apply）の戻り。null なら成功扱い。 */
let applyFailure: { status: number; error: string } | null = null;
let applyCalls: Array<Record<string, unknown>> = [];

beforeEach(() => {
  applyFailure = null;
  applyCalls = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const p = String(path);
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
    return jsonResponse({});
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderBlock(kind: OptionApplyKind, paymentLink: string | null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <OptionApplyBlock
        eventId="event-1"
        kind={kind}
        paymentLink={paymentLink}
        locale="ja"
        user={fakeUser}
      />,
    );
  });
  return { container, root };
}

function applyButton(container: HTMLElement) {
  return [...container.querySelectorAll('button')].find(
    (b) => b.textContent === '申し込む',
  );
}

describe('オプション申込ブロック', () => {
  it('リンク未設定なら未契約バッジと受付準備中（申込ボタンなし）', async () => {
    const { container, root } = await renderBlock('ads', null);
    const text = container.textContent ?? '';
    expect(text).toContain('広告オプション');
    expect(text).toContain('未契約');
    expect(text).toContain('受付準備中');
    expect(applyButton(container)).toBeUndefined();
    act(() => root.unmount());
  });

  it('リンク設定済みなら申込ボタンが出る（生リンクのアンカーは出ない）', async () => {
    const { container, root } = await renderBlock(
      'billing',
      'https://square.link/billing',
    );
    expect(container.textContent).toContain('課金オプション（出店者課金）');
    expect(applyButton(container)).toBeTruthy();
    const rawLinks = [...container.querySelectorAll('a')].filter((a) =>
      (a.getAttribute('href') ?? '').includes('square.link'),
    );
    expect(rawLinks.length).toBe(0);
    expect(container.textContent).not.toContain('受付準備中');
    act(() => root.unmount());
  });

  it('申込ボタンを押すと確認画面が出て、確認してから申込APIを呼び、決済URLへ遷移させる', async () => {
    const fakeWin = { location: { href: '' }, close: vi.fn(), opener: null as unknown };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakeWin as unknown as Window);
    const { container, root } = await renderBlock(
      'billing',
      'https://square.link/billing',
    );
    await act(async () => {
      applyButton(container)!.click();
    });
    // まず確認画面が出るだけで、申込APIも空タブもまだ動かない
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog, '申込確認画面が出る').toBeTruthy();
    expect(dialog!.textContent).toContain('申し込みの確認');
    expect(dialog!.textContent).toContain('課金オプション（出店者課金）');
    expect(dialog!.textContent).toContain('¥17,380（税込）');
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
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    // ポップアップブロック回避: クリックと同期して空タブを開く
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(applyCalls).toEqual([{ kind: 'billing' }]);
    expect(fakeWin.location.href).toBe('https://square.link/pay?mock=1');
    expect(fakeWin.close).not.toHaveBeenCalled();
    openSpy.mockRestore();
    act(() => root.unmount());
  });

  it('申込APIが失敗したら空タブを閉じてエラーを表示する', async () => {
    applyFailure = {
      status: 503,
      error: '現在、課金オプションの受付を準備中です。恐れ入りますが、しばらくお待ちください。',
    };
    const fakeWin = { location: { href: '' }, close: vi.fn(), opener: null as unknown };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakeWin as unknown as Window);
    const { container, root } = await renderBlock(
      'billing',
      'https://square.link/billing',
    );
    await act(async () => {
      applyButton(container)!.click();
    });
    const dialog = container.querySelector('[role="dialog"]');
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

  it('確認画面でキャンセルすると申込APIを呼ばず、確認画面が閉じる（広告は継続課金の条件も出る）', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const { container, root } = await renderBlock(
      'ads',
      'https://square.link/ads',
    );
    await act(async () => {
      applyButton(container)!.click();
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog, '申込確認画面が出る').toBeTruthy();
    expect(dialog!.textContent).toContain('広告オプション');
    expect(dialog!.textContent).toContain('¥17,380（税込）');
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
    expect(applyCalls).toEqual([]);
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    act(() => root.unmount());
  });
});
