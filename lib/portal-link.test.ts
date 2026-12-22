// lib/portal-link.test.ts
// 共通ポータル連携の検証: シークレット未設定では完全に無動作であること、
// 設定時は本家の登録 API 契約どおりの宛先・ヘッダー・ボディで送ること。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  badgeSnapshotChanged,
  buildRemoveLinkBody,
  buildUpsertLinkBody,
  isParticipationAddedToPortal,
  parseBadgeSnapshot,
  postPortalLink,
  unifiedPortalSessionUrl,
  PORTAL_LINK_API_URL,
  type PortalLinkDestination,
} from './portal-link-shared';

// サーバー側ヘルパーは firebase-admin を import するが、シークレット
// 未設定の経路では一切触らないことを、触ったら例外にする stub で担保する。
vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: () => {
      throw new Error('シークレット未設定では Firestore を読まない');
    },
  },
  authAdmin: {},
  messaging: {},
}));

const { isPortalLinkEnabled, syncUnifiedPortalTile } = await import(
  './portal-link'
);

const DESTINATION: PortalLinkDestination = {
  destinationId: 'event-1',
  name: 'テスト神社 初詣',
  iconUrl: '',
  themeColor: '#8e2a32',
  url: 'https://example.com/e/event-1',
  unreadCount: 3,
  couponCount: 2,
};

beforeEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
});

afterEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
  vi.restoreAllMocks();
});

describe('postPortalLink', () => {
  it('シークレット未設定では fetch を呼ばず false を返す', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const result = await postPortalLink(buildUpsertLinkBody('member-1', DESTINATION), {
      fetchFn,
    });
    expect(result).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('シークレット設定時は契約どおりの宛先・ヘッダー・ボディで送る', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const body = buildUpsertLinkBody('member-1', DESTINATION);
    const result = await postPortalLink(body, { secret: 'test-secret', fetchFn });
    expect(result).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(PORTAL_LINK_API_URL);
    expect(url).toBe('https://push-taro.com/api/portal/link');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-portal-secret': 'test-secret',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      action: 'upsert',
      product: 'hatsumode',
      identityKey: 'member-1',
      destination: DESTINATION,
    });
  });

  it('remove のボディは action / product / identityKey / destinationId の形', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const result = await postPortalLink(buildRemoveLinkBody('member-1', 'event-1'), {
      secret: 'test-secret',
      fetchFn,
    });
    expect(result).toBe(true);
    const [, init] = fetchFn.mock.calls[0];
    expect(JSON.parse(init.body as string)).toEqual({
      action: 'remove',
      product: 'hatsumode',
      identityKey: 'member-1',
      destinationId: 'event-1',
    });
  });

  it('送信が失敗しても例外を投げず false を返す', async () => {
    const fetchNg = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: false, status: 500 }));
    await expect(
      postPortalLink(buildRemoveLinkBody('m', 'e'), {
        secret: 's',
        fetchFn: fetchNg,
      }),
    ).resolves.toBe(false);
    const fetchThrow = vi.fn(async (_url: string, _init: RequestInit) => {
      throw new Error('network');
    });
    await expect(
      postPortalLink(buildRemoveLinkBody('m', 'e'), {
        secret: 's',
        fetchFn: fetchThrow,
      }),
    ).resolves.toBe(false);
  });

  it('環境変数のシークレットでも送れる', async () => {
    process.env.PORTAL_LINK_SECRET = 'env-secret';
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const result = await postPortalLink(buildRemoveLinkBody('m', 'e'), { fetchFn });
    expect(result).toBe(true);
    const [, init] = fetchFn.mock.calls[0];
    expect(init.headers).toMatchObject({ 'x-portal-secret': 'env-secret' });
  });
});

describe('unifiedPortalSessionUrl', () => {
  it('session の入口に link_product と link_key を付ける', () => {
    expect(unifiedPortalSessionUrl('member-1')).toBe(
      'https://push-taro.com/api/portal/session?link_product=hatsumode&link_key=member-1',
    );
  });

  it('1タップ追加の遷移では added_destination も付ける', () => {
    expect(
      unifiedPortalSessionUrl('member-1', { addedDestinationId: 'event-1' }),
    ).toBe(
      'https://push-taro.com/api/portal/session?link_product=hatsumode&link_key=member-1&added_destination=event-1',
    );
  });
});

describe('isParticipationAddedToPortal（追加済み判定）', () => {
  it('portalAddedAt があれば追加済み', () => {
    expect(
      isParticipationAddedToPortal({
        portalAddedAt: '2026-12-22T03:00:00.000Z',
      }),
    ).toBe(true);
  });

  it('自動同期時代の控え（portalLinkSnapshot）があれば追加済みとして扱う', () => {
    expect(
      isParticipationAddedToPortal({
        portalLinkSnapshot: { unreadCount: 0, couponCount: 1 },
      }),
    ).toBe(true);
  });

  it('控えが無ければ未追加（空文字・壊れた控えも未追加）', () => {
    expect(isParticipationAddedToPortal({})).toBe(false);
    expect(isParticipationAddedToPortal(null)).toBe(false);
    expect(isParticipationAddedToPortal(undefined)).toBe(false);
    expect(isParticipationAddedToPortal({ portalAddedAt: '  ' })).toBe(false);
    expect(
      isParticipationAddedToPortal({
        portalLinkSnapshot: { unreadCount: '0', couponCount: 1 },
      }),
    ).toBe(false);
  });
});

describe('バッジの控え', () => {
  it('parseBadgeSnapshot は数値のペアだけを通す', () => {
    expect(parseBadgeSnapshot({ unreadCount: 1, couponCount: 2 })).toEqual({
      unreadCount: 1,
      couponCount: 2,
    });
    expect(parseBadgeSnapshot(null)).toBeNull();
    expect(parseBadgeSnapshot({ unreadCount: '1', couponCount: 2 })).toBeNull();
    expect(parseBadgeSnapshot(undefined)).toBeNull();
  });

  it('badgeSnapshotChanged は控えなし・件数変化で true', () => {
    const next = { unreadCount: 1, couponCount: 0 };
    expect(badgeSnapshotChanged(null, next)).toBe(true);
    expect(badgeSnapshotChanged({ unreadCount: 1, couponCount: 0 }, next)).toBe(
      false,
    );
    expect(badgeSnapshotChanged({ unreadCount: 0, couponCount: 0 }, next)).toBe(
      true,
    );
    expect(badgeSnapshotChanged({ unreadCount: 1, couponCount: 1 }, next)).toBe(
      true,
    );
  });

  it('badgeSnapshotChanged は件数が同じでも送信日が今日でなければ true', () => {
    const next = { unreadCount: 1, couponCount: 0 };
    expect(
      badgeSnapshotChanged(
        { unreadCount: 1, couponCount: 0, syncedDate: '2026-12-20' },
        next,
        '2026-12-21',
      ),
    ).toBe(true);
    expect(
      badgeSnapshotChanged(
        { unreadCount: 1, couponCount: 0, syncedDate: '2026-12-21' },
        next,
        '2026-12-21',
      ),
    ).toBe(false);
    // 旧控え（syncedDate なし）は送り直しになる
    expect(
      badgeSnapshotChanged({ unreadCount: 1, couponCount: 0 }, next, '2026-12-21'),
    ).toBe(true);
  });

  it('badgeSnapshotChanged はアイコンが変わったら件数が同じでも true', () => {
    const next = {
      unreadCount: 1,
      couponCount: 0,
      iconUrl: 'https://example.com/icon.png',
    };
    // 旧控え（iconUrl なし）はアイコン付きで送り直しになる
    expect(badgeSnapshotChanged({ unreadCount: 1, couponCount: 0 }, next)).toBe(
      true,
    );
    expect(
      badgeSnapshotChanged(
        { unreadCount: 1, couponCount: 0, iconUrl: 'https://example.com/old.png' },
        next,
      ),
    ).toBe(true);
    expect(
      badgeSnapshotChanged(
        { unreadCount: 1, couponCount: 0, iconUrl: 'https://example.com/icon.png' },
        next,
      ),
    ).toBe(false);
    expect(
      parseBadgeSnapshot({
        unreadCount: 1,
        couponCount: 0,
        iconUrl: 'https://example.com/icon.png',
      }),
    ).toEqual({
      unreadCount: 1,
      couponCount: 0,
      iconUrl: 'https://example.com/icon.png',
    });
  });

  it('parseBadgeSnapshot は syncedDate を保持する', () => {
    expect(
      parseBadgeSnapshot({ unreadCount: 1, couponCount: 2, syncedDate: '2026-12-21' }),
    ).toEqual({ unreadCount: 1, couponCount: 2, syncedDate: '2026-12-21' });
    expect(
      parseBadgeSnapshot({ unreadCount: 1, couponCount: 2, syncedDate: 123 }),
    ).toEqual({ unreadCount: 1, couponCount: 2 });
  });
});

describe('サーバー側ヘルパーの無動作ガード', () => {
  it('シークレット未設定では isPortalLinkEnabled が false で同期も読み取りなしで戻る', async () => {
    expect(isPortalLinkEnabled()).toBe(false);
    const event = { id: 'event-1' } as Parameters<
      typeof syncUnifiedPortalTile
    >[0];
    await expect(syncUnifiedPortalTile(event, 'member-1')).resolves.toBe(false);
  });
});
