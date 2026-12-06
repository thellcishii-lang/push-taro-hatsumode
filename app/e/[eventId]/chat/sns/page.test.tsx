// @vitest-environment jsdom
// SNS投稿画面の戻り先テスト。
// 2026-12-06 の E2E 指摘: 投稿画面（お題・SNS）は参拝者ハブと
// 出店者ハブの両方から入れるのに、戻り先が参拝者ハブ固定だと
// 出店者が参拝者側のトーク一覧へ落ちてしまう。入ってきた側の
// ハブへ戻す（入口は ?from=exhibitor、無ければ参拝者ハブ）。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

// テストごとに ?from= の値を差し替えるための共有ホルダ
const navState = vi.hoisted(() => ({ search: '' }));

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(null);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => {},
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
  useSearchParams: () => new URLSearchParams(navState.search),
}));

beforeEach(() => {
  navState.search = '';
});

afterEach(() => {
  document.body.innerHTML = '';
});

async function renderPage() {
  const { default: SnsComposerPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<SnsComposerPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('SNS投稿画面の戻り先', () => {
  it('入口が無ければ、戻るリンクは参拝者ハブを指す', async () => {
    const { container, root } = await renderPage();
    const back = container.querySelector(`a[href="/e/${EVENT_ID}/chat"]`);
    expect(back).not.toBeNull();
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/exhibitor/chat"]`),
    ).toBeNull();
    await act(async () => root.unmount());
  });

  it('出店者ハブから入ったら（?from=exhibitor）、戻るリンクは出店者ハブを指す', async () => {
    navState.search = 'from=exhibitor';
    const { container, root } = await renderPage();
    const back = container.querySelector(
      `a[href="/e/${EVENT_ID}/exhibitor/chat"]`,
    );
    expect(back).not.toBeNull();
    expect(container.querySelector(`a[href="/e/${EVENT_ID}/chat"]`)).toBeNull();
    await act(async () => root.unmount());
  });
});
