// @vitest-environment jsdom
// 管理画面ナビ（AdminNav）の出し分けテスト。
// 2026-12-06 の E2E 指摘: ログイン直後の主催者トップ（イベント設定）の
// 左メニューには「イベント設定」しかなく、AI設定へ辿り着けなかった。
// トップではイベント設定の直下に AI設定の導線を出す（AI設定はイベント
// 単位: 1つなら直行、複数ならイベント名付きで1行ずつ）。
// イベント内メニューは従来どおり（AI設定は⑪に1つだけ、二重に出ない）。
import { describe, it, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AdminNav } from './AdminNav';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderNav(el: React.ReactElement): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(el);
  });
  return container;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
});

function links(c: HTMLDivElement): Array<{ href: string; text: string }> {
  return Array.from(c.querySelectorAll('a')).map((a) => ({
    href: a.getAttribute('href') ?? '',
    text: (a.textContent ?? '').trim(),
  }));
}

describe('AdminNav（主催者トップ）', () => {
  it('イベントが無い場合はイベント設定のみで、AI設定の行は出ない', () => {
    const c = renderNav(<AdminNav current="設定" locale="ja" aiEvents={[]} />);
    expect(c.textContent).toContain('イベント設定');
    expect(c.textContent).not.toContain('AI設定');
    expect(links(c).filter((l) => l.href.endsWith('/ai'))).toHaveLength(0);
  });

  it('イベントが1つなら、イベント設定の直下に「AI設定」がそのイベントのAI設定へ直行する', () => {
    const c = renderNav(
      <AdminNav current="設定" locale="ja" aiEvents={[{ id: 'ev1', name: '飯能神社' }]} />,
    );
    const ai = links(c).filter((l) => l.href === '/event-admin/ev1/ai');
    expect(ai).toHaveLength(1);
    expect(ai[0].text).toBe('AI設定');
    // 並び順: イベント設定（現在地）の次が AI設定
    const rows = Array.from(c.querySelectorAll('nav > *')).map((n) =>
      (n.textContent ?? '').trim(),
    );
    expect(rows[0]).toBe('イベント設定');
    expect(rows[1]).toBe('AI設定');
  });

  it('イベントが複数なら、イベント名付きで1行ずつ並ぶ', () => {
    const c = renderNav(
      <AdminNav
        current="設定"
        locale="ja"
        aiEvents={[
          { id: 'evA', name: '神社A' },
          { id: 'evB', name: '神社B' },
        ]}
      />,
    );
    const ai = links(c).filter((l) => l.href.endsWith('/ai'));
    expect(ai).toEqual([
      { href: '/event-admin/evA/ai', text: 'AI設定（神社A）' },
      { href: '/event-admin/evB/ai', text: 'AI設定（神社B）' },
    ]);
  });
});

describe('AdminNav（イベント内）', () => {
  it('AI設定は⑪に1つだけ出て、トップ用の行は混ざらない', () => {
    const c = renderNav(
      <AdminNav eventId="ev1" eventName="飯能神社" current="ダッシュボード" locale="ja" />,
    );
    const ai = links(c).filter((l) => l.href === '/event-admin/ev1/ai');
    expect(ai).toHaveLength(1);
    expect(ai[0].text).toBe('⑪ AI設定');
    // トップ専用の「イベント設定」行は出ない（戻りリンクは「イベント一覧」）
    expect(links(c).filter((l) => l.text === 'イベント設定')).toHaveLength(0);
  });
});
