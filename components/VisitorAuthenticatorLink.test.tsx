// @vitest-environment jsdom
// components/VisitorAuthenticatorLink.test.tsx
// Authenticator 連携の入口（トグル＋モーダル）の表示確認。
// - 未連携: トグルはオフ、機種変更（復旧）の分岐が先に出る（未登録モード）
// - 連携済み: トグルはオン、復旧IDが出る
// - ポータル連携済み（製品側は未連携）: 「連携済み（ポータル）」で
//   製品側の手順は出さず、解除はポータル側のみと案内する
// - どちらも未連携: ポータルで連携すれば全製品が対象になる案内と入口が出る
// - 連携は任意であり、状態取得に失敗してもオフ表示に倒れる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const fakeUser = {
  uid: 'visitor-uid-1',
  getIdToken: async () => 'test-token',
};

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({
  auth: {},
}));

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => fakeUser,
}));

const fetchState = vi.hoisted(() => ({
  linked: false,
  recoveryId: null as string | null,
  portalCovered: false,
  portalRecoveryId: null as string | null,
  memberId: 'member-1' as string | null,
  portalAdded: false,
  addCalls: [] as string[],
  mergeIssueCode: 'ABCD-2345' as string | null,
}));

beforeEach(() => {
  fetchState.linked = false;
  fetchState.recoveryId = null;
  fetchState.portalCovered = false;
  fetchState.portalRecoveryId = null;
  fetchState.memberId = 'member-1';
  fetchState.portalAdded = false;
  fetchState.addCalls = [];
  fetchState.mergeIssueCode = 'ABCD-2345';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/portal/add')) {
        fetchState.addCalls.push(init?.method ?? 'GET');
      }
      const body = url.includes('/api/portal/merge-code')
        ? fetchState.mergeIssueCode
          ? { code: fetchState.mergeIssueCode, expiresAt: '2026-12-22T09:10:00.000Z' }
          : { error: '先にマイポータルへ追加してください', code: 'not_linked' }
        : url.includes('/api/portal/add')
        ? init?.method === 'POST'
          ? {
              added: true,
              alreadyAdded: false,
              memberId: 'member-1',
              portalUrl:
                'https://push-taro.com/api/portal/session?link_product=hatsumode&link_key=member-1&added_destination=event-1',
            }
          : { registered: true, added: fetchState.portalAdded, memberId: 'member-1' }
        : url.includes('/api/authenticator/status')
        ? {
            linked: fetchState.linked,
            recoveryId: fetchState.recoveryId,
            portalCovered: fetchState.portalCovered,
            portalRecoveryId: fetchState.portalRecoveryId,
            memberId: fetchState.memberId,
          }
        : url.includes('/api/authenticator/start')
          ? {
              recoveryId: '8KQ3Z-9W4MD',
              otpauthUri:
                'otpauth://totp/Push-taro%3A8KQ3Z-9W4MD?secret=JBSWY3DPEHPK3PXP&issuer=Push-taro&algorithm=SHA1&digits=6&period=30',
              secretBase32: 'JBSWY3DPEHPK3PXP',
            }
          : {};
      const failed =
        url.includes('/api/portal/merge-code') && !fetchState.mergeIssueCode;
      return {
        ok: !failed,
        status: failed ? 400 : 200,
        json: async () => body,
      } as Response;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderLink(mode: 'registered' | 'unregistered') {
  const { VisitorAuthenticatorLink } = await import('./VisitorAuthenticatorLink');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<VisitorAuthenticatorLink locale="ja" mode={mode} eventId="event-1" />);
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return { container, root };
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('VisitorAuthenticatorLink', () => {
  it('未連携ではトグルがオフで、引き継ぎ・連携の入口が出る', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('引き継ぎ・連携');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    await act(async () => root.unmount());
  });

  it('未登録モードでトグルを押すと、機種変更（復旧）の分岐が先に出る', async () => {
    const { container, root } = await renderLink('unregistered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    expect(container.textContent).toContain('復旧ID');
    expect(container.textContent).toContain('引き継ぐと、前の端末では使えなくなります');
    await act(async () => root.unmount());
  });

  it('同じスマホ用に、otpauth ディープリンクとセットアップキーが出る', async () => {
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    const openAppLink = [...container.querySelectorAll('a')].find((a) =>
      (a.getAttribute('href') || '').startsWith('otpauth://'),
    );
    expect(openAppLink).toBeTruthy();
    expect(openAppLink?.getAttribute('href')).toContain('secret=JBSWY3DPEHPK3PXP');
    expect(openAppLink?.textContent).toContain('Authenticatorアプリで開く');
    expect(container.textContent).toContain('Authenticatorアプリを開く');
    expect(container.textContent).toContain('アプリに出た6桁のコードをこの画面に入れる');
    expect(container.textContent).toContain('セットアップキー');
    expect(container.textContent).toContain('JBSW Y3DP EHPK 3PXP');
    expect(container.textContent).toContain('8KQ3Z-9W4MD');
    await act(async () => root.unmount());
  });

  it('iPhoneではパスワードアプリへの注意とセットアップキー案内が出る', async () => {
    const originalUa = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      configurable: true,
    });
    try {
      const { container, root } = await renderLink('registered');
      const toggle = container.querySelector('button[role="switch"]');
      await click(toggle as Element);
      for (let i = 0; i < 6; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
      }
      expect(container.textContent).toContain('「パスワード」アプリが開くことがあります');
      expect(container.textContent).toContain('セットアップキー');
      await act(async () => root.unmount());
    } finally {
      Object.defineProperty(navigator, 'userAgent', {
        value: originalUa,
        configurable: true,
      });
    }
  });

  it('連携完了では復旧IDの保存案内が大きく出る', async () => {
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    const codeInput = container.querySelector(
      'input[autocomplete="one-time-code"]',
    ) as HTMLInputElement;
    expect(codeInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setter?.call(codeInput, '123456');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const linkButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '連携する',
    );
    expect(linkButton).toBeTruthy();
    await click(linkButton as Element);
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    expect(container.textContent).toContain(
      '復旧IDをコピーして大切に保管してください。これが無いと、復旧出来ません',
    );
    expect(container.textContent).toContain('スクリーンショットを撮るか、メモに保存してください');
    await act(async () => root.unmount());
  });

  it('連携済みではトグルがオンで復旧IDが出る', async () => {
    fetchState.linked = true;
    fetchState.recoveryId = '8KQ3Z-9W4MD';
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    expect(container.textContent).toContain('復旧IDをコピーして大切に保管してください。これが無いと、復旧出来ません');
    expect(container.textContent).toContain('両方を失くすと引き継げません');
    await act(async () => root.unmount());
  });

  it('どちらも未連携では、ポータルで全製品が対象になる案内と入口が出る', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('1回の連携で全製品');
    const portalLink = [...container.querySelectorAll('a')].find((a) =>
      (a.getAttribute('href') || '').includes('push-taro.com/api/portal/session'),
    );
    expect(portalLink).toBeTruthy();
    expect(portalLink?.getAttribute('href')).toContain('link_product=hatsumode');
    expect(portalLink?.getAttribute('href')).toContain('link_key=member-1');
    expect(portalLink?.textContent).toContain('マイポータルに追加');
    await act(async () => root.unmount());
  });

  it('マイポータルへの入口は1つだけで、「共通ポータルとは？」で説明が開く', async () => {
    const { container, root } = await renderLink('registered');
    const portalLinks = [...container.querySelectorAll('a')].filter(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLinks).toHaveLength(1);
    expect(container.textContent).not.toContain('あなた専用の入口');
    const aboutButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('共通ポータルとは？'),
    );
    expect(aboutButton).toBeTruthy();
    await click(aboutButton as Element);
    expect(container.textContent).toContain('あなた専用の入口');
    expect(container.textContent).toContain('連携は任意です');
    await act(async () => root.unmount());
  });

  it('引き継ぎの分岐では、ポータルの復旧IDも使えることが出る', async () => {
    const { container, root } = await renderLink('unregistered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    expect(container.textContent).toContain('共通ポータルの復旧IDでも引き継げます');
    await act(async () => root.unmount());
  });

  it('ポータル連携済みでは「連携済み（ポータル）」で、製品側の手順は出ない', async () => {
    fetchState.portalCovered = true;
    fetchState.portalRecoveryId = '8KQ3Z-9W4MD';
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(toggle.disabled).toBe(true);
    expect(container.textContent).toContain('連携済み（ポータル）');
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    expect(container.textContent).toContain('後から追加された製品も含め');
    expect(container.textContent).toContain('この画面では解除できません');
    // トグルを押しても製品側の連携手順（QR発行）や解除確認は開かない
    await click(toggle as Element);
    expect(container.textContent).not.toContain('セットアップキー');
    expect(container.textContent).not.toContain('連携を解除しますか');
    const portalLink = [...container.querySelectorAll('a')].find((a) =>
      (a.getAttribute('href') || '').includes('push-taro.com/api/portal/session'),
    );
    expect(portalLink?.getAttribute('href')).toContain('link_key=member-1');
    await act(async () => root.unmount());
  });

  it('本人キーが取れない間は素のポータル URL を出さない（別会員を作らない）', async () => {
    fetchState.memberId = null;
    const { container, root } = await renderLink('registered');
    const hrefs = [...container.querySelectorAll('a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).not.toContain('https://push-taro.com/portal');
    expect(
      hrefs.some((href) => (href || '').includes('push-taro.com/api/portal/session')),
    ).toBe(false);
    const portalLink = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLink?.getAttribute('href')).toBe('#');
    await act(async () => root.unmount());
  });

  it('製品側とポータルの両方が連携済みなら製品側の表示を優先する', async () => {
    fetchState.linked = true;
    fetchState.recoveryId = '8KQ3Z-9W4MD';
    fetchState.portalCovered = true;
    fetchState.portalRecoveryId = '8KQ3Z-9W4MD';
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    expect(container.textContent).not.toContain('連携済み（ポータル）');
    await act(async () => root.unmount());
  });

  it('未追加では「マイポータルに追加」で、押すと追加APIを呼ぶ', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('マイポータルに追加');
    expect(container.textContent).toContain(
      '追加すると、このイベントの通知とチャットがマイポータルにまとまります',
    );
    expect(container.textContent).not.toContain('マイポータルに追加済み');
    const portalLink = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLink).toBeTruthy();
    await click(portalLink as Element);
    expect(fetchState.addCalls).toContain('POST');
    await act(async () => root.unmount());
  });

  it('追加済みでは「マイポータルに追加済み」で、入口はキー付きURL', async () => {
    fetchState.portalAdded = true;
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('マイポータルに追加済み');
    expect(container.textContent).toContain(
      'ホーム画面のポータルに入っていない場合は',
    );
    // 分かれたポータルをまとめる導線も出る
    expect(container.textContent).toContain('ポータルが分かれてしまったら');
    const portalLink = [...container.querySelectorAll('a')].find((a) =>
      (a.textContent || '').includes('マイポータルに追加済み'),
    );
    expect(portalLink?.getAttribute('href')).toContain('link_key=member-1');
    expect(portalLink?.getAttribute('href')).not.toContain('added_destination');
    await act(async () => root.unmount());
  });

  it('分かれたポータル: ここで統合コードを表示してコピーでき、貼り先が案内される', async () => {
    fetchState.portalAdded = true;
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const { container, root } = await renderLink('registered');
    const openButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('ポータルが分かれてしまったら'),
    );
    await click(openButton as Element);
    expect(container.textContent).toContain(
      'ホーム画面のマイポータルを開いて、設定（⚙）の「ポータルをまとめる」に貼ってください',
    );
    const issueButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '統合コードを表示',
    );
    expect(issueButton).toBeTruthy();
    await click(issueButton as Element);
    expect(container.textContent).toContain('ABCD-2345');
    expect(container.textContent).toContain('10分以内に1回だけ使えます');
    // 逆向き（ポータル側で出したコードの入力）も予備として残る
    expect(container.textContent).toContain('逆向き');
    const copyButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'コピー',
    );
    await click(copyButton as Element);
    expect(writeText).toHaveBeenCalledWith('ABCD-2345');
    expect(container.textContent).toContain('コピーしました');
    await act(async () => root.unmount());
  });

  it('未連携で統合コードを表示すると、先に追加する案内が出る', async () => {
    fetchState.portalAdded = true;
    fetchState.mergeIssueCode = null;
    const { container, root } = await renderLink('registered');
    const openButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('ポータルが分かれてしまったら'),
    );
    await click(openButton as Element);
    const issueButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '統合コードを表示',
    );
    await click(issueButton as Element);
    expect(container.textContent).toContain(
      '先に「マイポータルに追加」してから',
    );
    await act(async () => root.unmount());
  });

  it('未登録ビューでは従来どおり「共通ポータルを開く」', async () => {
    const { container, root } = await renderLink('unregistered');
    expect(container.textContent).toContain('共通ポータルを開く');
    expect(container.textContent).not.toContain('マイポータルに追加');
    await act(async () => root.unmount());
  });
});
