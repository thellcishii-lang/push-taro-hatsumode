// @vitest-environment jsdom
// 出店者チャットの会話セクションのレイアウトテスト。
// 2026-12-06 の E2E 指摘（参拝者側と同じ）: 会話がページの流れの中に
// あり、発言が増えると入力欄が下がってしまう。会話セクションは
// 高さ固定の縦並びにし、発言一覧だけが内部でスクロールして、
// 入力欄はセクションの下部に固定する。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

const fakeUser = {
  uid: `exhibitor:${EVENT_ID}:shop1`,
  getIdToken: async () => 'fake-token',
};

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

const SUMMARY = {
  chat: { shopMode: 'paid', shopChatPrice: null, organizerShopEnabled: false },
  exhibitor: {
    id: 'shop1',
    name: 'テスト屋台',
    chatComment: '',
    chatActive: true,
  },
  inquiryAvailable: true,
  threads: [
    {
      id: 'th1',
      pairType: 'member-exhibitor',
      memberName: '参拝者A',
      status: 'open',
      lastMessageText: 'お客さまの発言です',
      lastSender: 'member',
      lastMessageAt: '2026-12-06T10:00:00.000Z',
      unread: 0,
    },
  ],
  totalUnread: 0,
  roomAvailable: false,
  roomLastMessageText: '',
  roomLastMessageAt: '',
  organizerComment: '',
  siteEnabled: false,
  theme: { enabled: false, title: '', lastPostText: '', lastPostAt: '' },
  social: { enabled: false, lastPostAt: '' },
};

beforeEach(() => {
  // jsdom には scrollIntoView が無いので、行タップ時のスクロールを無効化
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/chat/exhibitor/threads/th1')) {
        return jsonResponse({
          messages: [
            {
              id: 'em1',
              sender: 'member',
              text: 'お客さまの発言です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:00:00.000Z',
            },
            {
              id: 'em2',
              sender: 'exhibitor',
              text: 'お店からの返信です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:01:00.000Z',
            },
          ],
        });
      }
      if (url.includes('/chat/exhibitor')) {
        return jsonResponse(SUMMARY);
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: ExhibitorChatPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ExhibitorChatPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('出店者チャットの会話セクション', () => {
  it('会話は高さ固定の縦並びで、一覧だけが内部スクロールし、入力欄は下部の固定枠にある', async () => {
    const { container, root } = await renderPage();
    // トーク一覧の行をタップして会話を開く
    const row = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('参拝者A'),
    );
    expect(row).toBeDefined();
    await act(async () => {
      row!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[type="text"]',
    );
    expect(input).not.toBeNull();
    // 入力欄を含む会話セクション
    const section = input!.closest('section')!;
    expect(section).not.toBeNull();
    expect(section.style.display).toBe('flex');
    expect(section.style.flexDirection).toBe('column');

    const scroll =
      [...section.querySelectorAll<HTMLElement>('div')].find(
        (el) => el.style.overflowY === 'auto',
      ) ?? null;
    expect(scroll).not.toBeNull();
    expect(scroll!.style.minHeight).toBe('0');
    expect(scroll!.textContent).toContain('お客さまの発言です');
    expect(scroll!.textContent).toContain('お店からの返信です');
    expect(scroll!.contains(input)).toBe(false);

    let block: HTMLElement = input!;
    while (block.parentElement !== section) {
      block = block.parentElement!;
    }
    expect(block.style.flexShrink).toBe('0');
    await act(async () => root.unmount());
  });
});
