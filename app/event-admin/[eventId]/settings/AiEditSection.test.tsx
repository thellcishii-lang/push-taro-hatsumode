// @vitest-environment jsdom
// app/event-admin/[eventId]/settings/AiEditSection.test.tsx
// 主催者のAI編集連携: キー発行後は1回限り・24時間期限の連携URLと、
// キー入りの接続メッセージ（URLを開けないAI向け）の両方を表示・
// コピーできる。URLをコピーしたらURL表示だけ消え、メッセージは残る。
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AiEditSection } from './AiEditSection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_TOKEN = 'test-token-456';
const TEST_KEY = 'test-key-789';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('AiEditSection（連携URL＋接続メッセージ）', () => {
  it('発行後は連携URLと接続メッセージの両方が出て、別々にコピーできる', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const callApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { connectToken: TEST_TOKEN, key: TEST_KEY };
      }
      if (path.includes('ai-edit-logs')) return { logs: [] };
      return { keys: [] };
    });
    await act(async () => {
      root.render(
        React.createElement(AiEditSection, {
          eventId: 'event-1',
          locale: 'ja',
          callApi,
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

    const origin = window.location.origin;
    const connectUrl = `${origin}/ai-connect/${TEST_TOKEN}`;
    const text = container.textContent ?? '';
    // 連携URL（石井さん指定の文言そのまま）
    expect(text).toContain(connectUrl);
    expect(text).toContain('連携URLをコピー');
    expect(text).toContain('連携するAIにこのURLをコピーして渡して下さい。連携用URLは1度だけ開けるリンクで、発行から24時間で期限切れになります。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。');
    // 接続メッセージ（実キー・実ID入りベースURL・ガイド・setup-status）
    expect(text).toContain('接続メッセージをコピー');
    const pre = container.querySelector('pre');
    expect(pre).toBeTruthy();
    const message = pre?.textContent ?? '';
    expect(message).toContain(`${origin}/ai-edit-guide`);
    expect(message).toContain('- イベントID: event-1');
    expect(message).toContain(
      `- APIのベースURL: ${origin}/api/ai/v1/events/event-1`,
    );
    expect(message).toContain(
      `${origin}/api/ai/v1/events/event-1/setup-status`,
    );
    expect(message).toContain(`- AI編集キー: ${TEST_KEY}`);
    expect(message).toContain(`- 認証ヘッダ: X-AI-Key: ${TEST_KEY}`);
    expect(message).toContain('まずセットアップ状況（GET ');
    expect(message).toContain('ガイド付きセットアップ');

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
    const copyUrlButton = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('連携URLをコピー'),
    );
    await act(async () => {
      copyUrlButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(writeText).toHaveBeenCalledWith(connectUrl);
    const after = container.textContent ?? '';
    expect(after).not.toContain(connectUrl);
    expect(after).toContain('コピーしました');
    expect(container.querySelector('pre')?.textContent ?? '').toContain(
      TEST_KEY,
    );
  });
});
