// app/api/events/[eventId]/registration-status/route.ts
// 参拝者本人の登録状態の確認。来場者ページが開くたびに呼び、登録済みの
// 端末には登録バナー（プッシュ通知を受け取る）を出さないために使う。
// 認証は他の参拝者 API と同じ作法: 端末認証のトークンから memberId を導く。
import { NextResponse } from 'next/server';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getVisitorRegistrationStatus } from '@/lib/event-register';
import { getEvent } from '@/lib/event-store';
import { syncUnifiedPortalTile } from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;

  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;

  const result = await getVisitorRegistrationStatus(eventId, auth.memberId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  // 来場者トップを開くたびに呼ばれるので、登録済みなら共通ポータルの
  // バッジ件数をここで同期する（件数が変わったときだけ送信される。
  // シークレット未設定の間は無動作で、失敗しても状態確認は成立させる）。
  if (result.registered) {
    try {
      const event = await getEvent(eventId);
      if (event) await syncUnifiedPortalTile(event, auth.memberId);
    } catch (error) {
      console.warn('[portal-link] バッジ同期に失敗:', error);
    }
  }

  // memberId は、画面が共通ポータルの入口リンク（本人キーの紐付け）に使う。
  // pushEnabled は、本人の実際の購読（トークン）の有無。画面は現在の
  // 開き方ではなくこちらで「通知が有効か」を表示する。
  return NextResponse.json({
    registered: result.registered,
    pushEnabled: result.pushEnabled,
    memberId: auth.memberId,
  });
}
