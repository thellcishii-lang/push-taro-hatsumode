// @vitest-environment jsdom
// components/ExhibitorAiKeySection.test.tsx
// 出店者・広告主のAI連携: キー発行後は1回限り・24時間期限の連携URLと、
// キー入りの接続メッセージ（URLを開けないAI向け）の両方を表示・
// コピーできる。URLをコピーしたらURL表示だけ消え、メッセージは残る。
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExhibitorAiKeySection from './ExhibitorAiKeySection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_TOKEN = 'test-token-123';
const TEST_KEY = 'test-key-456';

async function renderAndIssue(kind: 'shop' | 'advertiser') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return {
        connectToken: TEST_TOKEN,
        key: TEST_KEY,
        eventId: 'event-1',
        exhibitorId: 'exh-1',
      };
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

describe('ExhibitorAiKeySection（連携URL＋接続メッセージ）', () => {
  it.each(['shop', 'advertiser'] as const)(
    '%s: 発行後は連携URLと接続メッセージの両方が出て、別々にコピーできる',
    async (kind) => {
      const writeText = vi.fn(async (_text: string) => {});
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      const { container } = await renderAndIssue(kind);
      const origin = window.location.origin;
      const connectUrl = `${origin}/ai-connect/${TEST_TOKEN}`;
      const text = container.textContent ?? '';
      // 連携URL（石井さん指定の文言そのまま）
      expect(text).toContain(connectUrl);
      expect(text).toContain('連携URLをコピー');
      expect(text).toContain('連携するAIにこのURLをコピーして渡して下さい。連携用URLは1度だけ開けるリンクで、発行から24時間で期限切れになります。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。');
      // 接続メッセージ（実キー・ID・ベースURL・ガイド）
      expect(text).toContain('接続メッセージをコピー');
      const textarea = container.querySelector('textarea');
      expect(textarea).toBeTruthy();
      const message = textarea?.value ?? '';
      expect(message).toContain(`${origin}/ai-edit-guide`);
      expect(message).toContain('- イベントID: event-1');
      expect(message).toContain(
        kind === 'advertiser' ? '- 広告主ID: exh-1' : '- 出店者ID: exh-1',
      );
      expect(message).toContain(
        `- APIのベースURL（最初のアクセス先）: ${origin}/api/ai/v1/me`,
      );
      expect(message).toContain(`- 自分専用キー: ${TEST_KEY}`);
      expect(message).toContain(`- 認証ヘッダ: X-AI-Key: ${TEST_KEY}`);
      expect(message).toContain('まず最初のアクセス先（GET ');

      // 接続メッセージをコピーできる
      const copyMessageButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('接続メッセージをコピー'));
      await act(async () => {
        copyMessageButton?.dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
      });
      expect(writeText).toHaveBeenCalledWith(message);

      // URLをコピーしたらURL表示だけ消え、メッセージは残る
      const copyUrlButton = Array.from(
        container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('連携URLをコピー'));
      await act(async () => {
        copyUrlButton?.dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
      });
      expect(writeText).toHaveBeenCalledWith(connectUrl);
      const after = container.textContent ?? '';
      expect(after).not.toContain(connectUrl);
      expect(after).toContain('コピーしました');
      expect(container.querySelector('textarea')?.value ?? '').toContain(
        TEST_KEY,
      );
    },
  );
});
