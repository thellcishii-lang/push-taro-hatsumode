// lib/event-site-pages.ts
// 特設サイトの説明ページとお題投稿の Firestore 読み書き層（Admin SDK）。
// データ配置（イベント単位で名前空間を分ける原則どおり）:
// - events/{eventId}/sitePages/{pageId}: 説明ページ
// - events/{eventId}/themePosts/{postId}: お題への投稿
// 検証・正規化は lib/event-site.ts の純粋関数に寄せる。
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import {
  MAX_PUBLIC_THEME_POSTS,
  parseSitePage,
  parseThemePost,
  type SitePage,
  type SitePageInput,
  type ThemePost,
  type ThemePostInput,
} from './event-site';
import { resolveMemberDisplayNames } from './member-display-name';

export const SITE_PAGES_COLLECTION = 'sitePages';
export const THEME_POSTS_COLLECTION = 'themePosts';

function sitePagesRef(eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(SITE_PAGES_COLLECTION);
}

function themePostsRef(eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(THEME_POSTS_COLLECTION);
}

function bySortOrder(a: SitePage, b: SitePage): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** 説明ページの一覧。主催者用は下書きも含む全件、公開用は公開済みだけ。 */
export async function listSitePages(
  eventId: string,
  options?: { publishedOnly?: boolean },
): Promise<SitePage[]> {
  const snap = await sitePagesRef(eventId).get();
  const pages = snap.docs
    .map((doc) => parseSitePage(doc.id, doc.data()))
    .sort(bySortOrder);
  return options?.publishedOnly
    ? pages.filter((page) => page.published && page.title)
    : pages;
}

export async function getSitePage(
  eventId: string,
  pageId: string,
): Promise<SitePage | null> {
  const snap = await sitePagesRef(eventId).doc(pageId).get();
  if (!snap.exists) return null;
  return parseSitePage(snap.id, snap.data());
}

export async function createSitePage(
  eventId: string,
  input: SitePageInput,
): Promise<SitePage> {
  const ref = sitePagesRef(eventId).doc();
  await ref.set({
    title: input.title,
    topImageUrl: input.topImageUrl,
    introImageSide: input.introImageSide,
    blocks: input.blocks,
    published: input.published,
    sortOrder: input.sortOrder,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  const created = await getSitePage(eventId, ref.id);
  if (!created) throw new Error('ページの作成に失敗しました');
  return created;
}

export async function updateSitePage(
  eventId: string,
  pageId: string,
  input: SitePageInput,
): Promise<SitePage | null> {
  const ref = sitePagesRef(eventId).doc(pageId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  await ref.update({
    title: input.title,
    topImageUrl: input.topImageUrl,
    introImageSide: input.introImageSide,
    blocks: input.blocks,
    published: input.published,
    sortOrder: input.sortOrder,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return getSitePage(eventId, pageId);
}

export async function deleteSitePage(
  eventId: string,
  pageId: string,
): Promise<boolean> {
  const ref = sitePagesRef(eventId).doc(pageId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}

// ─── お題の投稿 ───

/** お題への投稿を作成する。投稿者の memberId は表示には出さない。 */
export async function createThemePost(
  eventId: string,
  memberId: string,
  input: ThemePostInput,
): Promise<ThemePost> {
  const ref = themePostsRef(eventId).doc();
  await ref.set({
    memberId,
    name: input.name,
    text: input.text,
    hidden: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  const snap = await ref.get();
  return parseThemePost(snap.id, snap.data());
}

/**
 * お題投稿の一覧（新しい順）。
 * 公開用は非表示を除いて最大 MAX_PUBLIC_THEME_POSTS 件、
 * 主催者のモデレーション用は非表示も含めて多めに返す。
 */
export async function listThemePosts(
  eventId: string,
  options?: { includeHidden?: boolean; limit?: number },
): Promise<ThemePost[]> {
  const limit = options?.limit ?? MAX_PUBLIC_THEME_POSTS;
  const snap = await themePostsRef(eventId)
    .orderBy('createdAt', 'desc')
    .limit(options?.includeHidden ? limit : limit * 2)
    .get();
  const posts = snap.docs
    .map((doc) => parseThemePost(doc.id, doc.data()))
    .filter((post) => post.text);
  const visible = options?.includeHidden
    ? posts
    : posts.filter((post) => !post.hidden);
  const page = visible.slice(0, limit);
  // 名前は正本で解決し、名前変更が過去の投稿にも反映されるようにする
  const displayNames = await resolveMemberDisplayNames(
    eventId,
    page.map((post) => post.memberId),
  );
  return page.map((post) => ({
    ...post,
    name: displayNames.get(post.memberId) || post.name,
  }));
}

/** 主催者のモデレーション: 投稿の表示／非表示を切り替える。 */
export async function setThemePostHidden(
  eventId: string,
  postId: string,
  hidden: boolean,
): Promise<boolean> {
  const ref = themePostsRef(eventId).doc(postId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.update({ hidden });
  return true;
}
