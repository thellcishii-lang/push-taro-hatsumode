// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/reject/route.ts
// AI編集: 広告の却下。管理画面と同じ lib/event-ads.ts の
// rejectShopAd を通す（申請中の版だけが破棄され、掲載版は変わら
// ない）。申請中が無ければ 409、出店者が無ければ 404。
// 却下もガイドの確認ルール（確認カード＋明示的な承認がある場合
// だけ呼ぶ）を守る前提で用意する。実行したら編集履歴に残す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { rejectShopAd } from '@/lib/event-ads';
import { getExhibitor } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const result = await rejectShopAd(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  const summary = `広告を却下しました（「${exhibitor?.name ?? exhibitorId}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'reject',
    target: 'ads',
    summary,
  });
  return NextResponse.json({ ok: true, ad: result.ad, summary });
}
