// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/cancel/route.ts
// AI編集: 出店者課金（月額サブスク）の解約。管理画面と同じ
// lib/event-billing.ts の cancelShopBilling を通す（Stripe 側の
// サブスクリプションも止める。主催者の操作による解約では掲載は
// 止めない）。一括払いには解約操作はない（lib 側で 400 を返す）。
// 解約はお金の操作なので、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。実行したら編集
// 履歴に残す。
// 集金オプションが無効な契約では 404 にして存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  cancelShopBilling,
  findEnabledBillingOrganizer,
} from '@/lib/event-billing';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findEnabledBillingOrganizer(guard.event.ownerUid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }

  const result = await cancelShopBilling(
    db,
    organizer.contractId,
    eventId,
    exhibitorId,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  const summary = `出店者課金を解約しました（「${exhibitor?.name ?? exhibitorId}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'shop-billings',
    summary,
  });
  return NextResponse.json({ ok: true, billing: result.billing, summary });
}
