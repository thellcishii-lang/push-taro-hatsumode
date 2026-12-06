// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/route.ts
// AI編集: 出店者課金（集金）の発行。管理画面の発行（POST
// /api/events/[eventId]/shop-billings/[exhibitorId]）とまったく同じ
// 検証・ガードを通し、主催者自身の Stripe で支払いページ
// （Checkout）の URL を発行する。カード情報は Stripe のホスト型
// ページで扱い、このアプリには一切触れない。支払い自体は出店者が
// そのページで行う（AI が支払うことはない）。
// 課金形態は一括払いのみ（初詣は期間限定の行事のため、月額サブスク
// は扱わない。subscription や未指定は 400 で断る）。
// 既にサブスクリプションがある出店者・一括払いが支払い済みの
// 出店者には再発行しない（409）。
// 発行はお金の操作なので、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。発行した URL は
// この一度のレスポンスでしか分からないため、主催者へそのまま正確
// に伝えるためのもの（ガイドに明記）。編集履歴に残す要約には
// URL を含めない。
// 集金オプションが無効な契約では 404 にして存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  findEnabledBillingOrganizer,
  getShopBilling,
  parseBillingAmount,
  parseBillingType,
  startShopBilling,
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const amount = parseBillingAmount(body.amount);
  if (!amount.ok) {
    return NextResponse.json({ error: amount.error }, { status: 400 });
  }
  const billingType = parseBillingType(body.billingType);
  if (!billingType.ok) {
    return NextResponse.json({ error: billingType.error }, { status: 400 });
  }
  // 初詣は一括払いのみ。未指定は parseBillingType が subscription 扱いに
  // するため、one-time の明示指定だけを通す（管理画面と同じ）。
  if (billingType.value !== 'one-time') {
    return NextResponse.json(
      { error: '初詣では一括払いのみ利用できます' },
      { status: 400 },
    );
  }

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return NextResponse.json(
      { error: '出店者が見つかりません' },
      { status: 404 },
    );
  }

  const existing = await getShopBilling(db, eventId, exhibitorId);
  if (existing?.stripeSubscriptionId && existing.status !== 'canceled') {
    return NextResponse.json(
      {
        error:
          'この出店者には既にサブスクリプションがあります。金額を変更する場合は解約してから再度お作りください',
      },
      { status: 409 },
    );
  }
  if (existing?.status === 'paid') {
    return NextResponse.json(
      {
        error:
          'この出店者は一括払いが支払い済みです。新しい課金は発行できません',
      },
      { status: 409 },
    );
  }

  try {
    const result = await startShopBilling(db, {
      contractId: organizer.contractId,
      eventId,
      exhibitorId,
      exhibitorName: exhibitor.name,
      amount: amount.value,
      billingType: billingType.value,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    const summary = `出店者課金を発行しました（「${exhibitor.name}」・一括払い ${amount.value}円）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'shop-billings',
      summary,
    });
    return NextResponse.json({
      ok: true,
      billing: result.billing,
      checkoutUrl: result.checkoutUrl,
      summary,
    });
  } catch {
    return NextResponse.json(
      { error: 'Stripeとの通信に失敗しました。時間をおいて再度お試しください' },
      { status: 502 },
    );
  }
}
