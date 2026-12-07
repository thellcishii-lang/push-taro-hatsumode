// @vitest-environment jsdom
// components/ExhibitorAdSection.test.tsx
// 消込画面の広告セクション:
// - 広告主はプレビューのみ（掲載中・申請中の表示と案内文だけで、
//   編集フォーム＝タイトル入力や申請ボタンは出ない）
// - 出店者は従来どおり編集フォームが出る
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExhibitorAdSection from './ExhibitorAdSection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const AD_STATE = {
  enabled: true,
  price: null,
  freeMode: true,
  status: null,
  paid: false,
  published: true,
  ad: {
    live: {
      imageUrl: null,
      title: '掲載中の広告',
      text: '掲載中の本文',
      linkUrl: null,
      coupon: null,
    },
    pending: null,
    pendingSubmittedAt: null,
    approvedAt: '2026-12-20T00:00:00.000Z',
    lastRejectedAt: null,
  },
};

async function renderSection(kind: 'shop' | 'advertiser') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callApi = vi.fn(async () => AD_STATE);
  await act(async () => {
    root.render(
      React.createElement(ExhibitorAdSection, {
        eventId: 'event-1',
        locale: 'ja',
        callApi,
        kind,
      }),
    );
  });
  // 初回読み込み（useEffect の fetch）を流す
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

describe('ExhibitorAdSection', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('広告主: プレビューのみで、編集フォームは出ない', async () => {
    const { container, root } = await renderSection('advertiser');
    const text = container.textContent ?? '';
    // 掲載中の内容は見える
    expect(text).toContain('掲載中の広告');
    // 編集はAI連携で行う旨の案内が出る
    expect(text).toContain('広告の作成と編集はAI連携で行います');
    // タイトル入力・本文入力・申請ボタンは無い
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(text).not.toContain('広告のタイトル');
    root.unmount();
  });

  it('出店者: 従来どおり編集フォームが出る', async () => {
    const { container, root } = await renderSection('shop');
    const text = container.textContent ?? '';
    expect(text).toContain('掲載中の広告');
    expect(text).toContain('広告のタイトル');
    expect(container.querySelector('input')).not.toBeNull();
    expect(container.querySelector('textarea')).not.toBeNull();
    root.unmount();
  });
});
