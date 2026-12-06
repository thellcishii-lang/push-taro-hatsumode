// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/payment/route.ts
// AI編集: 広告の入金確認（主催者の手動記録）。管理画面と同じ
// lib/event-ads.ts の setAdPayment を通す。
// body: { action: 'paid' | 'unpaid' | 'canceled', note?: string }
// - 'paid': 入金を確認したとして記録する。有料の広告は承認済みなら
//   この時点で掲載が始まり、クーポンも有効化される。
// - 'unpaid': 未入金に戻す。'canceled': 掲載を終了する。
// どちらも掲載が止まり、クーポン実体は無効化される。
// お金の記録なので、ガイドの確認ルール（確認カード＋明示的な承認が
// ある場合だけ呼ぶ）を守る前提で用意する。実行したら編集履歴に残す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { setAdPayment, type AdPaymentAction } from '@/lib/event-ads';
import { getExhibitor } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

const ACTION_SUMMARIES: Record<AdPaymentAction, string> = {
  paid: '広告の入金を確認しました',
  unpaid: '広告を未入金に戻しました',
  canceled: '広告の掲載を終了しました',
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const action = body.action;
  if (action !== 'paid' && action !== 'unpaid' && action !== 'canceled') {
    return NextResponse.json(
      { error: 'action が不正です' },
      { status: 400 },
    );
  }
  const note = typeof body.note === 'string' ? body.note : null;

  const result = await setAdPayment(
    eventId,
    exhibitorId,
    action as AdPaymentAction,
    note,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  const summary = `${ACTION_SUMMARIES[action as AdPaymentAction]}（「${exhibitor?.name ?? exhibitorId}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'ads',
    summary,
  });
  return NextResponse.json({ ok: true, placement: result.placement, summary });
}
