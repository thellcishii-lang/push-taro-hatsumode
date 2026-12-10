// app/api/events/[eventId]/options/apply/route.ts
// 主催者向け: 契約オプション（集金＝課金オプション／広告オプション）の申込。
//
// 本家の /api/hatsumode-billing-option・/api/hatsumode-ads-option と同じ流れ:
//   1. 申込インテント（status='pending_payment'）をサーバー側に作成する
//   2. 識別クエリ付きの決済URLを組み立てる
//   3. 申込受付メール（決済リンク付き）を申込者本人（契約者のメール
//      アドレス）へ、申込通知メールを運営へ送る。送信失敗でも申込
//      自体は維持する（ベストエフォート）
//   4. 決済URLを返し、画面側がそれを開く
//
// 決済リンク（環境変数）が未設定の間は 503 で受付自体を止める
// （壊れた申込を作らない）。契約中のオプションは二重申込できないよう 400。
// オプションの有効化は決済確認後のプロビジョニング（本家→初詣）で行い、
// このAPIでは行わない。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import { optionPaymentLinks } from '@/lib/option-links';
import {
  HATSUMODE_OPTION_AMOUNT_CHARGED,
  HATSUMODE_OPTION_PRICE,
  OPTION_APPLY_LABELS,
  buildOptionPaymentUrl,
  createOptionApplicationIntent,
  isOptionApplyKind,
} from '@/lib/option-apply';
import {
  sendAdsOptionApplicationEmail,
  sendBillingOptionApplicationEmail,
  sendOptionApplicationOperatorEmail,
} from '@/lib/option-apply-emails';

export const dynamic = 'force-dynamic';

/** 契約中（申込できない）場合のメッセージ。本家の文面にそろえる。 */
const ALREADY_CONTRACTED_MESSAGES = {
  billing: '課金オプションは既にご契約中です。',
  ads: '広告オプションはすでに有効です。',
} as const;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  // 主催者本人の確認（認証・所有者・初回パスワード変更ゲートを含む）。
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const kind = body?.kind;
  if (!isOptionApplyKind(kind)) {
    return NextResponse.json(
      { error: 'オプションの指定が不正です' },
      { status: 400 },
    );
  }
  const label = OPTION_APPLY_LABELS[kind];

  try {
    const organizer = await findOrganizerByOwnerUid(guard.event.ownerUid);
    if (!organizer) {
      return NextResponse.json(
        { error: '契約者情報が見つかりません' },
        { status: 404 },
      );
    }

    // 契約中のオプションは二重申込できない
    const alreadyEnabled =
      kind === 'billing'
        ? organizer.billingOptionEnabled
        : organizer.adsOptionEnabled;
    if (alreadyEnabled) {
      return NextResponse.json(
        { error: ALREADY_CONTRACTED_MESSAGES[kind] },
        { status: 400 },
      );
    }

    // 決済リンク未設定の間は受付自体を止める（壊れた申込を作らない）
    const links = optionPaymentLinks(process.env);
    const paymentLink =
      kind === 'billing' ? links.billingPaymentLink : links.adsPaymentLink;
    if (!paymentLink) {
      return NextResponse.json(
        {
          error: `現在、${label}の受付を準備中です。恐れ入りますが、しばらくお待ちください。`,
        },
        { status: 503 },
      );
    }

    const intentId = await createOptionApplicationIntent({
      kind,
      contractId: organizer.contractId,
      eventId,
      email: organizer.email,
    });

    // 本家の決済フローと同じく、識別用のクエリを付けて返す
    const paymentUrl = buildOptionPaymentUrl(
      paymentLink,
      organizer.contractId,
      kind,
      intentId,
    );

    // 申込受付メール（決済リンク付き）。失敗しても申込自体は維持する
    const emailInput = {
      organizerName: organizer.companyName || guard.event.name || '',
      priceExcl: HATSUMODE_OPTION_PRICE,
      amountCharged: HATSUMODE_OPTION_AMOUNT_CHARGED,
      paymentUrl,
    };
    if (kind === 'billing') {
      await sendBillingOptionApplicationEmail(organizer.email, emailInput);
    } else {
      await sendAdsOptionApplicationEmail(organizer.email, emailInput);
    }
    // 運営宛ての申込通知（2026-12-10 Ishii 指示）。こちらもベストエフォート
    await sendOptionApplicationOperatorEmail({
      kind,
      eventName: guard.event.name || '',
      eventId,
      contractId: organizer.contractId,
      organizerName: organizer.companyName || guard.event.name || '',
      organizerEmail: organizer.email,
      amountCharged: HATSUMODE_OPTION_AMOUNT_CHARGED,
      intentId,
    });

    return NextResponse.json({
      success: true,
      intentId,
      paymentUrl,
    });
  } catch (error: any) {
    console.error('[option-apply] POST エラー:', error);
    return NextResponse.json(
      { error: error?.message || '処理に失敗しました' },
      { status: 500 },
    );
  }
}
