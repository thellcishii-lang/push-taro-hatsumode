// app/api/portal/merge-code/route.ts
/**
 * ポータル統合コードの入力（参拝者画面「引き継ぎ・連携」）。
 *
 * 開く場所ごとに共通ポータルが分かれてしまったとき（ホーム画面の
 * ポータルにこのイベントが入っていない等）、残したいポータルの
 * 設定画面で発行した統合コードをここで入力し、本人の会員を
 * そちらへ統合する。仕組みは本家 lib/portal-merge-code.ts。
 *
 * 本人確認は他の参拝者 API と同じく端末認証の ID トークン。
 * memberId は別名解決済み（タイル同期・ポータル入口と同じキー）。
 * コード推測対策として厳しめのレート制限を掛ける。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { redeemPortalMergeCode } from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(
    request,
    'portal-merge-code',
    10,
    60 * 1000,
  );
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  const auth = await memberIdFromRequest(request);
  if ('error' in auth) return auth.error;

  const body = (await request.json().catch(() => ({}))) as {
    eventId?: unknown;
    code?: unknown;
  };
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!eventId || !code || code.length > 32) {
    return NextResponse.json(
      { error: '統合コードが正しくありません' },
      { status: 400 },
    );
  }
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }

  const result = await redeemPortalMergeCode(event, auth.memberId, code);
  if (result === 'not-registered') {
    return NextResponse.json(
      { error: 'このイベントに登録してから入力できます' },
      { status: 403 },
    );
  }
  if (result === 'failed') {
    return NextResponse.json(
      { error: '統合コードが正しくありません' },
      { status: 400 },
    );
  }
  return NextResponse.json({ merged: true, added: true });
}
