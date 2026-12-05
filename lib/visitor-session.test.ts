// lib/visitor-session.test.ts
// ensureVisitorUser の回帰テスト。
// 守ること: 既存セッション（特に出店者のカスタムトークンセッション）が
// ある端末で来場者向け画面を開いても、匿名サインインで上書きされない。
// 過去の事故: チャット画面がマウント直後（セッション復元前）に
// signInAnonymously を呼び、出店者セッションを別タブごと壊していた。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Auth, User } from 'firebase/auth';

const signInAnonymouslyMock = vi.fn();
vi.mock('firebase/auth', () => ({
  signInAnonymously: (...args: unknown[]) => signInAnonymouslyMock(...args),
}));

import { ensureVisitorUser } from './visitor-session';

function fakeUser(uid: string): User {
  return { uid } as unknown as User;
}

function fakeAuth(overrides: Partial<Auth>): Auth {
  return {
    currentUser: null,
    authStateReady: async () => {},
    ...overrides,
  } as unknown as Auth;
}

beforeEach(() => {
  signInAnonymouslyMock.mockReset();
});

describe('ensureVisitorUser', () => {
  it('既存セッション（出店者）があればそのまま返し、匿名サインインしない', async () => {
    const exhibitor = fakeUser('exhibitor:event1:shop1');
    const auth = fakeAuth({ currentUser: exhibitor });

    const result = await ensureVisitorUser(auth);

    expect(result).toBe(exhibitor);
    expect(signInAnonymouslyMock).not.toHaveBeenCalled();
  });

  it('復元途中は currentUser が null でも、復元完了後のセッションを返す', async () => {
    // マウント直後は null、authStateReady の解決時に復元済みになるケース
    const exhibitor = fakeUser('exhibitor:event1:shop1');
    const auth = fakeAuth({ currentUser: null });
    (auth as { authStateReady: () => Promise<void> }).authStateReady =
      async () => {
        (auth as { currentUser: User | null }).currentUser = exhibitor;
      };

    const result = await ensureVisitorUser(auth);

    expect(result).toBe(exhibitor);
    expect(signInAnonymouslyMock).not.toHaveBeenCalled();
  });

  it('セッションが無ければ匿名サインインして、そのユーザーを返す', async () => {
    const visitor = fakeUser('anon-uid-1');
    signInAnonymouslyMock.mockResolvedValue({ user: visitor });
    const auth = fakeAuth({ currentUser: null });

    const result = await ensureVisitorUser(auth);

    expect(signInAnonymouslyMock).toHaveBeenCalledTimes(1);
    expect(signInAnonymouslyMock).toHaveBeenCalledWith(auth);
    expect(result).toBe(visitor);
  });

  it('匿名サインインに失敗したら例外にせず null を返す', async () => {
    signInAnonymouslyMock.mockRejectedValue(new Error('network'));
    const auth = fakeAuth({ currentUser: null });

    const result = await ensureVisitorUser(auth);

    expect(result).toBeNull();
  });
});
