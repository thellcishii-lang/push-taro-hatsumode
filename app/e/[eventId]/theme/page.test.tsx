// @vitest-environment jsdom
// お題投稿画面の戻り先テスト。
// 2026-12-06 の E2E 指摘: ハブ（トーク一覧）のお題行から入ると、
// この画面からはチャットメインに戻る導線が無かった（下部は
// 「イベントページに戻る」だけ）。戻り先はチャットメイン
// （/e/{eventId}/chat）に置き換える。
// 同日の追加指摘: 出店者ハブから入った場合（?from=exhibitor）は
// 参拝者側ではなく出店者ハブ（/e/{eventId}/exhibitor/chat）へ戻す。
// 2026-12-07 の E2E 指摘: 戻るリンクが画面の下部（投稿一覧の後）に
// あるのはお題画面だけだったので、上部ヘッダーへ移した
// （SNS投稿画面と同じ、矢印＋タイトルの行）。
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

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  navState.search = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/public')) {
        return jsonResponse({
          event: { name: 'テスト神社', defaultLocale: 'ja' },
        });
      }
      if (url.includes('/site/theme')) {
        return jsonResponse({
          theme: { enabled: true, title: '今年の抱負' },
          posts: [],
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: ThemePostsPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ThemePostsPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('お題投稿画面の戻り先', () => {
  it('上部ヘッダーの戻るリンクはチャットメインを指し、下部には出ない', async () => {
    const { container, root } = await renderPage();
    const chatBacks = container.querySelectorAll(
      `a[href="/e/${EVENT_ID}/chat"]`,
    );
    // 戻るリンクは1つだけ（下部の分は残っていない）
    expect(chatBacks).toHaveLength(1);
    const chatBack = chatBacks[0];
    expect(chatBack.textContent).toContain('←');
    // ヘッダー内でタイトルより前にあり、投稿フォームより上にある
    const h1 = container.querySelector('h1');
    expect(h1).not.toBeNull();
    expect(
      chatBack.compareDocumentPosition(h1!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    expect(
      chatBack.compareDocumentPosition(textarea!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.querySelector(`a[href="/e/${EVENT_ID}"]`)).toBeNull();
    await act(async () => root.unmount());
  });

  it('出店者ハブから入ったら（?from=exhibitor）、戻るリンクは出店者ハブを指す', async () => {
    navState.search = 'from=exhibitor';
    const { container, root } = await renderPage();
    const chatBack = container.querySelector(
      `a[href="/e/${EVENT_ID}/exhibitor/chat"]`,
    );
    expect(chatBack).not.toBeNull();
    expect(chatBack?.textContent).toContain('←');
    expect(container.querySelector(`a[href="/e/${EVENT_ID}/chat"]`)).toBeNull();
    await act(async () => root.unmount());
  });
});
