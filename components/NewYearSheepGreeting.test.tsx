// @vitest-environment jsdom
// components/NewYearSheepGreeting.test.tsx
// 羊の挨拶の音まわり:
// - 表示時に合成の鳴き声（lib/sheep-bleat.ts）を試すこと
// - タップでは常に合成の鳴き声を鳴らし直すこと（表示時に
//   ブロックされていたかどうかに依らない）
// - 実録音源（lib/sheep-baa.ts）は挨拶では使わないこと
//   （おみくじ側だけが使う）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('@/lib/sheep-bleat', () => ({
  playSheepBleat: vi.fn(async () => 'blocked' as const),
}));
vi.mock('@/lib/sheep-baa', () => ({
  playSheepBaa: vi.fn(),
  primeSheepBaa: vi.fn(),
  SHEEP_BAA_DATA_URI: 'data:audio/mpeg;base64,AAAA',
}));

import { NewYearSheepGreeting } from './NewYearSheepGreeting';
import { playSheepBleat } from '@/lib/sheep-bleat';
import { playSheepBaa } from '@/lib/sheep-baa';
import { newYearGreetingStorageKey } from '@/lib/new-year-greeting';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const playBleatMock = vi.mocked(playSheepBleat);
const playBaaMock = vi.mocked(playSheepBaa);

async function renderGreeting() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onClose = vi.fn();
  await act(async () => {
    root.render(
      React.createElement(NewYearSheepGreeting, { locale: 'ja', onClose }),
    );
  });
  return { container, root, onClose };
}

async function tapSheep(container: HTMLElement) {
  const dialog = container.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  await act(async () => {
    dialog!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // 表示時の試行は自動再生ポリシーでブロックされた状況にする
  playBleatMock.mockResolvedValue('blocked');
  document.body.innerHTML = '';
  window.localStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('NewYearSheepGreeting', () => {
  it('表示時に合成の鳴き声を試し、実録音源は使わない', async () => {
    const { root } = await renderGreeting();
    expect(playBleatMock).toHaveBeenCalledTimes(1);
    expect(playBaaMock).not.toHaveBeenCalled();
    await act(async () => {
      root.unmount();
    });
  });

  it('タップでは常に合成の鳴き声を鳴らし、実録音源は使わない', async () => {
    const { container, root } = await renderGreeting();
    expect(playBleatMock).toHaveBeenCalledTimes(1);
    await tapSheep(container);
    // 表示時の1回 + タップの1回
    expect(playBleatMock).toHaveBeenCalledTimes(2);
    expect(playBaaMock).not.toHaveBeenCalled();
    // 挨拶文が出る
    expect(container.textContent).toContain('メェー！');
    expect(container.textContent).toContain('あけましておめでとうございます');
    await act(async () => {
      root.unmount();
    });
  });

  it('表示した瞬間に表示済みフラグが立つ（タップしなくても）', async () => {
    const { root } = await renderGreeting();
    const key = newYearGreetingStorageKey(new Date().getFullYear());
    expect(window.localStorage.getItem(key)).toBe('shown');
    await act(async () => {
      root.unmount();
    });
  });

  it('表示時に鳴らせた環境でも、タップでは合成の鳴き声を鳴らす', async () => {
    playBleatMock.mockResolvedValue('played');
    const { container, root } = await renderGreeting();
    expect(playBleatMock).toHaveBeenCalledTimes(1);
    await tapSheep(container);
    expect(playBleatMock).toHaveBeenCalledTimes(2);
    expect(playBaaMock).not.toHaveBeenCalled();
    await act(async () => {
      root.unmount();
    });
  });
});
