// app/api/events/[eventId]/social-posts/[postId]/route.ts
// SNS 投稿キューの投稿に対する主催者の操作。
// POST { action: 'skip' }: 「見送り」にする（投稿しない判断）。
// DELETE: キューから削除する。投稿済みのものは SNS 側に実物がある
// ため履歴として残し、削除できない。
// どちらの操作もキュー側だけのもので、お題の投稿自体は消えない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { deleteQueuedPost, skipSocialPost } from '@/lib/event-social';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; postId: string }> },
) {
  const { eventId, postId } = await params;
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
  const action =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).action
      : undefined;
  if (action !== 'skip') {
    return NextResponse.json(
      { error: '操作が不正です' },
      { status: 400 },
    );
  }

  const result = await skipSocialPost(db, eventId, postId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, post: result.post });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; postId: string }> },
) {
  const { eventId, postId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await deleteQueuedPost(db, eventId, postId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true });
}
