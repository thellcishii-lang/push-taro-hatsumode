// app/api/events/[eventId]/social-posts/route.ts
// SNS 投稿キューの投稿作成と一覧（主催者）。
// POST: 主催者が本文＋写真で投稿を作って「投稿待ち」に入れる
// （町おこし型の手動作成。snsPostEnabled はお題の自動投入だけを
// 制御し、手動作成は対象外）。
// GET: キューの一覧を、投稿済み・見送りも含めて返す。お題の投稿が
// 自動で入ったものと、手動で作ったものが同じキューに並ぶ。
// 実際の SNS 投稿は主催者自身の Muse がキュー確認 API 経由で
// 行う（製品は投稿しない）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import {
  createSocialPost,
  destinationsForPost,
  listSocialPosts,
  parseSocialPostInput,
} from '@/lib/event-social';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const parsed = parseSocialPostInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const post = await createSocialPost(db, eventId, parsed.value);
  return NextResponse.json({
    ok: true,
    post: { ...post, destinations: destinationsForPost(post) },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const posts = await listSocialPosts(db, eventId);
  return NextResponse.json({
    posts: posts.map((post) => ({
      ...post,
      destinations: destinationsForPost(post),
    })),
    // SNS 投稿が有効かどうかと確認フィルターも一緒に返す（管理画面の案内表示用）
    snsPostEnabled: guard.event.siteSettings.snsPostEnabled,
    snsFilters: guard.event.siteSettings.snsFilters,
  });
}
