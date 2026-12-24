// @vitest-environment jsdom
// components/ExhibitorAiKeySection.test.tsx
// 出店者・広告主のAI連携: キー発行後は連携URL（本文は最初に開いてから30分表示）
// だけを表示・コピーできる（接続メッセージやキーは画面に出さない）。
// URLをコピーしたらURL表示は消える。
import { resolveAppOrigin } from '@/lib/app-origin';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExhibitorAiKeySection from './ExhibitorAiKeySection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_TOKEN = 'test-token-123';

async function renderAndIssue(kind: 'shop' | 'advertiser') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return { connectToken: TEST_TOKEN };
    }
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

describe('ExhibitorAiKeySection（連携URLだけ）', () => {
  it.each(['shop', 'advertiser'] as const)(
    '%s: 発行後は連携URLだけが出て、コピーしたら消える',
    async (kind) => {
      const writeText = vi.fn(async (_text: string) => {});
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      const { container } = await renderAndIssue(kind);
      const origin = resolveAppOrigin();
      const connectUrl = `${origin}/ai-connect/${TEST_TOKEN}`;
      const text = container.textContent ?? '';
      // 連携URL（石井さん指定の文言そのまま）
      expect(text).toContain(connectUrl);
      expect(text).toContain('連携URLをコピー');
      expect(text).toContain('連携するAIにこのURLをコピーして渡して下さい。連携用URLは、最初に開いてから30分以内なら何度でも開けます。発行から24時間以内に開いて下さい。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。');
      // 接続メッセージ・キーは画面に出ない（URLだけ）
      expect(text).not.toContain('接続メッセージ');
      expect(text).not.toContain('X-AI-Key');
      expect(container.querySelector('textarea')).toBeNull();

      // URLをコピーしたらURL表示は消える
      const copyUrlButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('連携URLをコピー'));
      await act(async () => {
        copyUrlButton?.dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(connectUrl);
      const after = container.textContent ?? '';
      expect(after).not.toContain(connectUrl);
      expect(after).toContain('コピーしました');
    },
  );
});
