// @vitest-environment jsdom
// components/ExhibitorAiKeySection.test.tsx
// 出店者・広告主のAI連携: キー発行後は接続URLだけを表示・コピーする
// （2026-12-24 石井さん判断で接続メッセージのフォールバックは廃止）。
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExhibitorAiKeySection from './ExhibitorAiKeySection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_KEY = 'test-token-123';

async function renderAndIssue(kind: 'shop' | 'advertiser') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return { connectToken: TEST_KEY };
    return { keys: [] };
  });
  await act(async () => {
    root.render(
      React.createElement(ExhibitorAiKeySection, {
        eventId: 'event-1',
        locale: 'ja',
        callApi,
        kind,
      }),
    );
  });
  const issueButton = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.includes('AI連携URLを発行する'),
  );
  expect(issueButton).toBeTruthy();
  await act(async () => {
    issueButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('ExhibitorAiKeySection（接続URLのみ）', () => {
  it.each(['shop', 'advertiser'] as const)(
    '%s: 発行後は接続URLとコピーボタンだけが出て、接続メッセージは出ない',
    async (kind) => {
      const writeText = vi.fn(async (_text: string) => {});
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      const { container } = await renderAndIssue(kind);
      const text = container.textContent ?? '';
      const connectUrl = `${window.location.origin}/ai-connect/${TEST_KEY}`;
      expect(text).toContain(connectUrl);
      expect(text).toContain('連携URLをコピー');
      // フォールバックの接続メッセージ表示・コピーは無い
      expect(text).not.toContain('接続メッセージ');
      expect(text).not.toContain('文章をすべてコピー');
      expect(container.querySelector('textarea')).toBeNull();
      expect(text).toContain('連携するAIにこのURLをコピーして渡して下さい。連携用URLは1度だけ開けるリンクで、発行から24時間で期限切れになります。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。');
      // 生キーは接続URLの中の1回だけ（単体のキー表示は無い）
      expect(text.split(TEST_KEY).length - 1).toBe(1);

      const copyButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('連携URLをコピー'),
      );
      await act(async () => {
        copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(writeText).toHaveBeenCalledWith(connectUrl);
      // コピーしたらURL表示は消える
      expect(container.textContent ?? '').not.toContain(connectUrl);
    },
  );
});
