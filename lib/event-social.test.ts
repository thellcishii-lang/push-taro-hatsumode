// lib/event-social.test.ts
// SNS 投稿キューの純粋関数のテスト:
// - 投稿先の振り分け（すべて Threads、Instagram は画像付きのみ）
// - 投稿入力・完了URLの検証
// - 並び替え
// - 連携キーのハッシュ照合（scrypt）
import { describe, expect, it } from 'vitest';
import {
  destinationsForPost,
  generateQueueKeyMaterial,
  hashQueueKey,
  parsePostedUrl,
  parseSocialPostInput,
  SOCIAL_PHOTO_MAX_BYTES,
  socialPhotoStoragePath,
  sortSocialPostsNewestFirst,
  validateSocialPhoto,
  sortSocialPostsOldestFirst,
  verifyQueueKeyHash,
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
