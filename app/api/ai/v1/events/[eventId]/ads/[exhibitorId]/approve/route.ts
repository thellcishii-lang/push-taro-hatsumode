// app/api/ai/v1/events/[eventId]/ads/[exhibitorId]/approve/route.ts
// AI編集: 広告の承認。管理画面と同じ lib/event-ads.ts の
// approveShopAd を通す（申請中の版が掲載版に繰り上がり、クーポン
// 実体も同期される）。申請中が無ければ 409、出店者が無ければ 404。
// 承認は掲載開始に直結するお金の操作なので、ガイドの確認ルール
// （確認カード＋明示的な承認がある場合だけ呼ぶ）を守る前提で用意
// する。実行したら編集履歴（aiEditLogs）に残す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { approveShopAd } from '@/lib/event-ads';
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

  const result = await approveShopAd(eventId, exhibitorId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  const summary = `広告を承認しました（「${exhibitor?.name ?? exhibitorId}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'approve',
    target: 'ads',
    summary,
  });
  return NextResponse.json({ ok: true, ad: result.ad, summary });
}
