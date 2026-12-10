// lib/event-coupon-store.test.ts
// クーポンの保存層（作成・取得・認証の付け替え）をフェイク Firestore で
// 検証する:
// - お店の投稿で作ったクーポンは認証待ち（pendingApproval）で保存される
// - イベント全体の上限（couponCap）に達したら作成できない
// - 認証待ちのクーポンは取得（claim）できない
// - 認証（pendingApproval: true → false）で取得できるようになる
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
  counter: 0,
  couponCap: 100,
}));

function docSnapshot(path: string) {
  const data = state.store.get(path);
  return {
    exists: data !== undefined,
    id: path.split('/').pop() ?? path,
    data: () => data,
  };
}

function docRef(path: string): Record<string, unknown> {
  return {
    id: path.split('/').pop() ?? path,
    get: async () => docSnapshot(path),
    set: async (data: Record<string, unknown>) => {
      state.store.set(path, { ...data });
    },
    update: async (data: Record<string, unknown>) => {
      state.store.set(path, { ...(state.store.get(path) ?? {}), ...data });
    },
    delete: async () => {
      state.store.delete(path);
    },
    collection: (name: string) => collectionRef(`${path}/${name}`),
  };
}

function childDocs(path: string) {
  const prefix = `${path}/`;
  const docs: Array<{ id: string; data: () => Record<string, unknown> | undefined }> = [];
  for (const [key, value] of state.store.entries()) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (rest.includes('/')) continue;
    docs.push({ id: rest, data: () => value });
  }
  return docs;
}

function collectionRef(path: string): Record<string, unknown> {
  return {
    doc: (id?: string) =>
      docRef(`${path}/${id ?? `doc-${++state.counter}`}`),
    get: async () => ({ docs: childDocs(path) }),
    where: (field: string, _op: string, value: unknown) => ({
      get: async () => ({
        docs: childDocs(path).filter((doc) => doc.data()?.[field] === value),
      }),
    }),
    count: () => ({
      get: async () => ({ data: () => ({ count: childDocs(path).length }) }),
    }),
  };
}

vi.mock('./firebase-admin', () => ({
  db: { collection: (name: string) => collectionRef(name) },
}));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => new Date() },
}));
vi.mock('./event-store', () => ({
  getEvent: async (eventId: string) => ({
    id: eventId,
    couponCap: state.couponCap,
    defaultLocale: 'ja',
  }),
}));
vi.mock('./translate', () => ({
  translateText: async () => ({}),
}));

import {
  claimCoupon,
  createCoupon,
  getCoupon,
  updateCoupon,
} from './event-coupon';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';
const MEMBER_ID = 'member-1';

function seed(path: string, data: Record<string, unknown>) {
  state.store.set(path, data);
}

beforeEach(() => {
  state.store.clear();
  state.counter = 0;
  state.couponCap = 100;
  seed(`events/${EVENT_ID}/exhibitors/${EXHIBITOR_ID}`, {
    name: 'test 屋台',
    email: 'shop@example.com',
    lang: 'ja',
  });
  seed(`events/${EVENT_ID}/members/${MEMBER_ID}`, { deviceUid: 'device-1' });
});

describe('createCoupon（お店の投稿と上限）', () => {
  it('認証待ちの指定で作ると pendingApproval が保存される', async () => {
    const coupon = await createCoupon(EVENT_ID, {
      exhibitorId: EXHIBITOR_ID,
      title: 'りんご飴',
      pendingApproval: true,
    });
    expect(coupon.pendingApproval).toBe(true);
    const stored = await getCoupon(EVENT_ID, coupon.id);
    expect(stored?.pendingApproval).toBe(true);
  });

  it('指定が無ければ即公開（pendingApproval: false）で作る', async () => {
    const coupon = await createCoupon(EVENT_ID, {
      exhibitorId: EXHIBITOR_ID,
      title: 'りんご飴',
    });
    expect(coupon.pendingApproval).toBe(false);
  });

  it('イベント全体の上限に達したら作成できない', async () => {
    state.couponCap = 1;
    await createCoupon(EVENT_ID, {
      exhibitorId: EXHIBITOR_ID,
      title: '1件目',
    });
    await expect(
      createCoupon(EVENT_ID, { exhibitorId: EXHIBITOR_ID, title: '2件目' }),
    ).rejects.toThrow('クーポンはイベント全体で最大1件までです');
  });
});

describe('claimCoupon（認証待ちは取得できない）', () => {
  it('認証待ちのクーポンは 404 で取得できない', async () => {
    const coupon = await createCoupon(EVENT_ID, {
      exhibitorId: EXHIBITOR_ID,
      title: 'りんご飴',
      pendingApproval: true,
    });
    const result = await claimCoupon(EVENT_ID, coupon.id, MEMBER_ID);
    expect(result).toEqual({
      ok: false,
      status: 404,
      error: 'クーポンが見つかりません',
    });
  });

  it('認証されると取得できるようになる', async () => {
    const coupon = await createCoupon(EVENT_ID, {
      exhibitorId: EXHIBITOR_ID,
      title: 'りんご飴',
      pendingApproval: true,
    });
    await updateCoupon(EVENT_ID, coupon.id, { pendingApproval: false });
    const result = await claimCoupon(EVENT_ID, coupon.id, MEMBER_ID);
    expect(result.ok).toBe(true);
  });
});
