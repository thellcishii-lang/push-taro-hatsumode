// @vitest-environment jsdom
// アプリ内特設サイトビューアのテスト。
// - 特設サイトが iframe で開くこと（向き先は本家のサイト URL）
// - url / title を渡すと、アプリ内ページ（お店ページ等）も
//   同じ重ね表示で開けること
// - ヘッダーの「閉じる」で onClose が呼ばれ、呼び出し元へ戻れること
import { describe, it, expect, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SiteViewer } from './SiteViewer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function renderViewer(
  onClose: () => void,
  extra: { url?: string; title?: string } = {},
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(SiteViewer, {
        eventId: 'event-1',
        locale: 'ja',
        onClose,
        ...extra,
      }),
    );
  });
  return { container, root };
}

describe('SiteViewer', () => {
  it('特設サイトを iframe で開く', async () => {
    const { container, root } = await renderViewer(() => {});
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      'https://push-taro.com/hatsumode/site/event-1',
    );
    expect(container.textContent).toContain('特設サイト');
    await act(async () => {
      root.unmount();
    });
  });

  it('url と title を指定すると、そのページをその見出しで開く', async () => {
    const { container, root } = await renderViewer(() => {}, {
      url: '/e/event-1/exhibitors/shop1',
      title: 'お店ページを見る',
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe('/e/event-1/exhibitors/shop1');
    expect(iframe?.getAttribute('title')).toBe('お店ページを見る');
    expect(container.textContent).toContain('お店ページを見る');
    await act(async () => {
      root.unmount();
    });
  });

  it('「閉じる」を押すと onClose が呼ばれる', async () => {
    const onClose = vi.fn();
    const { container, root } = await renderViewer(onClose);
    const button = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    expect(button).toBeDefined();
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => {
      root.unmount();
    });
  });
});
