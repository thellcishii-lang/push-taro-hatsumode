// @vitest-environment jsdom
// components/EventHomeIcon.test.tsx
// ホーム画面アイコンの差し込み共通処理:
// - manifest リンクが差さり、片付けで外れること
// - アイコン設定済みなら apple-touch-icon がその画像を指すこと
//   （既存の link があれば href を書き換え、片付けで元に戻す）
// - appIconUrl を渡されない場合は公開 API から自分で取ること
// - 未設定なら apple-touch-icon は触らないこと
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EventHomeIcon } from './EventHomeIcon';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const CUSTOM_ICON = 'https://example.com/custom-icon.png';

function manifestLinks(): HTMLLinkElement[] {
  return Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]'),
  );
}

function appleLinks(): HTMLLinkElement[] {
  return Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="apple-touch-icon"]',
    ),
  );
}

async function renderIcon(props: React.ComponentProps<typeof EventHomeIcon>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(EventHomeIcon, props));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return { container, root };
}

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('EventHomeIcon', () => {
  it('manifest が差さり、アイコン設定済みなら apple-touch-icon も差さる。片付けで両方外れる', async () => {
    const { root } = await renderIcon({
      eventId: 'event-1',
      appIconUrl: CUSTOM_ICON,
      manifestHref: '/api/manifest/event/event-1/exhibitor',
    });
    expect(manifestLinks().map((l) => l.getAttribute('href'))).toEqual([
      '/api/manifest/event/event-1/exhibitor',
    ]);
    expect(appleLinks().map((l) => l.getAttribute('href'))).toEqual([
      CUSTOM_ICON,
    ]);
    await act(async () => root.unmount());
    expect(manifestLinks()).toEqual([]);
    expect(appleLinks()).toEqual([]);
  });

  it('既存の apple-touch-icon があれば href を書き換え、片付けで元に戻す', async () => {
    const existing = document.createElement('link');
    existing.rel = 'apple-touch-icon';
    existing.href = '/apple-icon';
    document.head.appendChild(existing);
    const { root } = await renderIcon({
      eventId: 'event-1',
      appIconUrl: CUSTOM_ICON,
    });
    expect(appleLinks().length).toBe(1);
    expect(existing.getAttribute('href')).toBe(CUSTOM_ICON);
    await act(async () => root.unmount());
    expect(existing.getAttribute('href')).toBe('/apple-icon');
  });

  it('アイコン未設定（null）なら apple-touch-icon は触らない', async () => {
    const { root } = await renderIcon({
      eventId: 'event-1',
      appIconUrl: null,
      manifestHref: '/api/manifest/event/event-1',
    });
    expect(manifestLinks().length).toBe(1);
    expect(appleLinks()).toEqual([]);
    await act(async () => root.unmount());
  });

  it('appIconUrl が渡されない場合は公開 API から取って差し替える', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ event: { appIconUrl: CUSTOM_ICON } }),
      })),
    );
    const { root } = await renderIcon({
      eventId: 'event-1',
      manifestHref: '/api/manifest/event/event-1/admin',
    });
    expect(appleLinks().map((l) => l.getAttribute('href'))).toEqual([
      CUSTOM_ICON,
    ]);
    await act(async () => root.unmount());
  });

  it('公開 API が失敗しても何も差さず、エラーにしない', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const { root } = await renderIcon({ eventId: 'event-1' });
    expect(appleLinks()).toEqual([]);
    await act(async () => root.unmount());
  });
});
