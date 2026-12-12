// @vitest-environment jsdom
// 広告主ログイン入口のテスト。広告主は消し込みをしないので、
// 出店者の消込ログイン画面ではなく「広告主 ログイン」の見出しで
// 出ることを守る（2026-12-12 指摘）。
import { describe, it, vi, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(null);
    return () => {};
  },
  signInWithCustomToken: async () => {},
  signOut: async () => {},
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    async start() {}
    async stop() {}
    async clear() {}
  },
}));

describe('広告主ログイン入口', () => {
  it('未ログインでは「広告主 ログイン」の見出しで出る', async () => {
    const { default: AdvertiserLoginPage } = await import('./page');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    await act(async () => {
      root.render(<AdvertiserLoginPage />);
    });
    expect(container.textContent).toContain('広告主 ログイン');
    expect(container.textContent).not.toContain('出店者 消込ログイン');
    await act(async () => {
      root.unmount();
    });
  });
});
