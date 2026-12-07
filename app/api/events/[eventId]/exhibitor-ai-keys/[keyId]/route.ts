// app/api/events/[eventId]/exhibitor-ai-keys/[keyId]/route.ts
// 出店者・広告主の自分専用AIキー: 自分のキーの失効。
// 実行できるのは出店者セッションだけ。他人のキーは失効できない
// （lib 側でキーに記録された exhibitorId と本人を照合する）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getRequestAuth } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import { revokeExhibitorAiKey } from '@/lib/exhibitor-ai-key';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; keyId: string }> },
) {
  const { eventId, keyId } = await params;
  const auth = await getRequestAuth(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return NextResponse.json(
      { error: 'このイベントの出店者として登録されていません' },
      { status: 403 },
    );
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor) {
    return NextResponse.json(
      { error: 'このイベントの出店者として登録されていません' },
      { status: 403 },
    );
  }
  const revoked = await revokeExhibitorAiKey(
    db,
    eventId,
    exhibitor.id,
    keyId,
  );
  if (!revoked) {
    return NextResponse.json(
      { error: 'キーが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
