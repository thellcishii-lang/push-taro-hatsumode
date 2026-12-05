// lib/event-social.test.ts
// SNS 投稿キューの純粋関数のテスト:
// - 投稿先の振り分け（すべて Threads、Instagram は画像付きのみ）
// - 投稿入力・完了URLの検証
// - 並び替え
// - 連携キーのハッシュ照合（scrypt）
// - 投稿写真の検証・保存先パス
// - 手動作成（createSocialPost）が queued で入り、お題由来でない
//   印（sourceThemePostId=null、authorName=''）を持つこと
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import {
  createSocialPost,
  destinationsForPost,
  generateQueueKeyMaterial,
  hashQueueKey,
  parsePostedUrl,
  parseSocialPostInput,
  selectPublicSocialPosts,
  socialPhotoStoragePath,
  sortSocialPostsNewestFirst,
  sortSocialPostsOldestFirst,
  validateSocialPhoto,
  verifyQueueKeyHash,
  MAX_PUBLIC_SOCIAL_POSTS,
  SOCIAL_PHOTO_MAX_BYTES,
  type SocialPost,
} from './event-social';

const post = (overrides: Partial<SocialPost> = {}): SocialPost => ({
  id: 'post-1',
  text: '本文',
  photoUrls: [],
  status: 'queued',
  sourceThemePostId: null,
  authorName: '',
  createdAt: '2026-12-31T00:00:00.000Z',
  postedAt: null,
  postedUrl: null,
  ...overrides,
});

describe('destinationsForPost（投稿先の振り分け）', () => {
  it('画像なしは Threads のみ', () => {
    expect(destinationsForPost(post({ photoUrls: [] }))).toEqual(['threads']);
  });
  it('画像付きは Threads と Instagram の両方', () => {
    expect(
      destinationsForPost(post({ photoUrls: ['https://example.com/a.jpg'] })),
    ).toEqual(['threads', 'instagram']);
  });
});

describe('parseSocialPostInput（投稿入力の検証）', () => {
  it('本文だけでも通る（写真は空）', () => {
    expect(parseSocialPostInput({ text: ' あけましておめでとう ' })).toEqual({
      ok: true,
      value: { text: 'あけましておめでとう', photoUrls: [] },
    });
  });
  it('空の本文は弾く', () => {
    expect(parseSocialPostInput({ text: '  ' }).ok).toBe(false);
    expect(parseSocialPostInput({}).ok).toBe(false);
    expect(parseSocialPostInput(null).ok).toBe(false);
  });
  it('写真は https のみ・4枚まで', () => {
    expect(
      parseSocialPostInput({ text: 'x', photoUrls: ['http://example.com/a.jpg'] }).ok,
    ).toBe(false);
    expect(
      parseSocialPostInput({
        text: 'x',
        photoUrls: Array.from({ length: 5 }, (_, i) => `https://example.com/${i}.jpg`),
      }).ok,
    ).toBe(false);
    expect(
      parseSocialPostInput({
        text: 'x',
        photoUrls: ['https://example.com/a.jpg'],
      }),
    ).toEqual({
      ok: true,
      value: { text: 'x', photoUrls: ['https://example.com/a.jpg'] },
    });
  });
});

describe('parsePostedUrl（完了URLの検証）', () => {
  it('未指定は null で通る', () => {
    expect(parsePostedUrl(undefined)).toEqual({ ok: true, value: null });
    expect(parsePostedUrl('')).toEqual({ ok: true, value: null });
  });
  it('https のURLだけ通る', () => {
    expect(parsePostedUrl('https://www.threads.net/t/abc')).toEqual({
      ok: true,
      value: 'https://www.threads.net/t/abc',
    });
    expect(parsePostedUrl('http://example.com').ok).toBe(false);
    expect(parsePostedUrl(123).ok).toBe(false);
  });
});

describe('並び替え', () => {
  const posts = [
    post({ id: 'b', createdAt: '2026-12-31T01:00:00.000Z' }),
    post({ id: 'a', createdAt: '2026-12-31T03:00:00.000Z' }),
    post({ id: 'c', createdAt: '2026-12-31T02:00:00.000Z' }),
  ];
  it('新しい順', () => {
    expect(sortSocialPostsNewestFirst(posts).map((p) => p.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });
  it('古い順', () => {
    expect(sortSocialPostsOldestFirst(posts).map((p) => p.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
  });
});

describe('validateSocialPhoto（投稿写真の検証）', () => {
  it('jpg/png/webp は拡張子付きで通る', () => {
    expect(validateSocialPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual({
      ok: true,
      extension: 'jpg',
    });
    expect(validateSocialPhoto({ contentType: 'image/png', size: 100 })).toEqual({
      ok: true,
      extension: 'png',
    });
    expect(validateSocialPhoto({ contentType: 'image/webp', size: 100 })).toEqual({
      ok: true,
      extension: 'webp',
    });
  });
  it('対応外の形式は弾く', () => {
    expect(validateSocialPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(validateSocialPhoto({ contentType: 'application/pdf', size: 100 }).ok).toBe(
      false,
    );
  });
  it('空ファイルと5MB超は弾く', () => {
    expect(validateSocialPhoto({ contentType: 'image/jpeg', size: 0 }).ok).toBe(
      false,
    );
    expect(
      validateSocialPhoto({
        contentType: 'image/jpeg',
        size: SOCIAL_PHOTO_MAX_BYTES,
      }).ok,
    ).toBe(true);
    expect(
      validateSocialPhoto({
        contentType: 'image/jpeg',
        size: SOCIAL_PHOTO_MAX_BYTES + 1,
      }).ok,
    ).toBe(false);
  });
});

describe('socialPhotoStoragePath（投稿写真の保存先）', () => {
  it('events/{eventId}/social-photos/{fileName} になる', () => {
    expect(socialPhotoStoragePath('event-1', 'abc.jpg')).toBe(
      'events/event-1/social-photos/abc.jpg',
    );
  });
});

// createSocialPost 用の最小フェイク Firestore。
// 本番の serverTimestamp は読み戻し時に Timestamp（toDate 持ち）に
// なるため、フェイクでも同じ形に倒す（lib/event-ai-edit.test.ts と同じ）。
function createFakeDb() {
  const store = new Map<string, Record<string, unknown>>();
  let autoId = 0;
  const convert = (data: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] = value instanceof FieldValue ? { toDate: () => new Date() } : value;
    }
    return out;
  };
  const docRef = (path: string) => ({
    id: path.split('/').pop() ?? path,
    set: async (data: Record<string, unknown>) => {
      store.set(path, convert(data));
    },
    get: async () => ({
      exists: store.has(path),
      id: path.split('/').pop() ?? path,
      data: () => {
        const data = store.get(path);
        return data ? { ...data } : undefined;
      },
    }),
    collection: (name: string) => collectionRef(`${path}/${name}`),
  });
  const collectionRef = (path: string) => ({
    doc: (id?: string) => docRef(`${path}/${id ?? `auto-${++autoId}`}`),
  });
  const db = { collection: (name: string) => collectionRef(name) };
  return { db: db as unknown as Firestore, store };
}

describe('selectPublicSocialPosts（特設サイト SNS 枠の可視ルール）', () => {
  it('手動投稿の queued / posted だけを新しい順のまま返す', () => {
    const posts = [
      post({ id: 'manual-queued', status: 'queued' }),
      post({ id: 'manual-posted', status: 'posted' }),
      post({ id: 'manual-skipped', status: 'skipped' }),
      post({ id: 'theme-queued', status: 'queued', sourceThemePostId: 'tp-1' }),
      post({ id: 'theme-posted', status: 'posted', sourceThemePostId: 'tp-2' }),
    ];
    expect(selectPublicSocialPosts(posts).map((p) => p.id)).toEqual([
      'manual-queued',
      'manual-posted',
    ]);
  });
  it('上限は MAX_PUBLIC_SOCIAL_POSTS 件', () => {
    const posts = Array.from({ length: 60 }, (_, i) =>
      post({ id: `p-${i}` }),
    );
    expect(selectPublicSocialPosts(posts)).toHaveLength(
      MAX_PUBLIC_SOCIAL_POSTS,
    );
  });
});

describe('createSocialPost（主催者の手動作成）', () => {
  it('queued で入り、sourceThemePostId=null・authorName は空になる', async () => {
    const { db, store } = createFakeDb();
    const created = await createSocialPost(db, 'event-1', {
      text: '元日の様子',
      photoUrls: ['https://example.com/a.jpg'],
    });
    expect(created.status).toBe('queued');
    expect(created.text).toBe('元日の様子');
    expect(created.photoUrls).toEqual(['https://example.com/a.jpg']);
    expect(created.sourceThemePostId).toBeNull();
    expect(created.authorName).toBe('');
    expect(created.postedAt).toBeNull();
    expect(created.postedUrl).toBeNull();
    const saved = [...store.values()][0];
    expect(saved.status).toBe('queued');
    expect(saved.sourceThemePostId).toBeNull();
  });
});

describe('連携キーのハッシュ', () => {
  it('発行したキーは照合でき、別のキーは弾く', async () => {
    const material = generateQueueKeyMaterial();
    const hash = await hashQueueKey(material.key);
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyQueueKeyHash(material.key, hash)).toBe(true);
    expect(await verifyQueueKeyHash('wrong-key', hash)).toBe(false);
    expect(await verifyQueueKeyHash('', hash)).toBe(false);
  });
});

describe('validateSocialPhoto（投稿写真の検証）', () => {
  it('jpg/png/webp を受け付け、拡張子を返す', () => {
    expect(validateSocialPhoto({ contentType: 'image/jpeg', size: 100 })).toEqual(
      { ok: true, extension: 'jpg' },
    );
    expect(validateSocialPhoto({ contentType: 'image/webp', size: 100 })).toEqual(
      { ok: true, extension: 'webp' },
    );
  });

  it('対応外の形式・空ファイル・上限超えを拒否する', () => {
    expect(validateSocialPhoto({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(validateSocialPhoto({ contentType: 'image/png', size: 0 }).ok).toBe(
      false,
    );
    expect(
      validateSocialPhoto({
        contentType: 'image/png',
        size: SOCIAL_PHOTO_MAX_BYTES + 1,
      }).ok,
    ).toBe(false);
  });

  it('socialPhotoStoragePath は social-photos 配下', () => {
    expect(socialPhotoStoragePath('ev1', 'a.jpg')).toBe(
      'events/ev1/social-photos/a.jpg',
    );
  });
});
