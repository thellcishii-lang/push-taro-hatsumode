// app/api/ai/v1/events/[eventId]/coupons/[couponId]/route.ts
// AI編集: クーポン1件の編集・公開/非公開の切り替え・削除。
// 保存は lib/event-coupon.ts の updateCoupon を通す（翻訳の作り直しは
// そちら側）。削除も同 lib の deleteCoupon を通し、参拝者の取得記録が
// 残っているクーポンは削除できず 409 を返す（履歴保護）。
// 削除は取り消せないため、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { deleteCoupon, getCoupon, updateCoupon } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const existing = await getCoupon(eventId, couponId);
  if (!existing) {
    return NextResponse.json(
      {
        error:
          'そのクーポンは見つかりません。先にクーポン一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  try {
    const coupon = await updateCoupon(eventId, couponId, {
      title: typeof body.title === 'string' ? body.title : undefined,
      description:
        typeof body.description === 'string' ? body.description : undefined,
      keywords: Array.isArray(body.keywords)
        ? body.keywords.filter((k): k is string => typeof k === 'string')
        : undefined,
      active: typeof body.active === 'boolean' ? body.active : undefined,
      imageUrl:
        typeof body.imageUrl === 'string' || body.imageUrl === null
          ? (body.imageUrl as string | null)
          : undefined,
    });
    if (!coupon) {
      return NextResponse.json(
        { error: 'そのクーポンは見つかりません。' },
        { status: 404 },
      );
    }
    const summary = `クーポンを変更しました（${coupon.exhibitorName}：「${coupon.title}」・${coupon.active ? '公開中' : '非公開'}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `coupons/${couponId}`,
      summary,
    });
    return NextResponse.json({ coupon, summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  try {
    const result = await deleteCoupon(eventId, couponId);
    if (!result.ok && result.reason === 'not-found') {
      return NextResponse.json(
        {
          error:
            'そのクーポンは見つかりません。先にクーポン一覧を取得して、idを確認してください。',
        },
        { status: 404 },
      );
    }
    if (!result.ok) {
      // 取得記録が残っているクーポンは履歴保護のため削除できない。
      // 代替として非公開化（PUT で active: false）を案内する。
      return NextResponse.json(
        {
          error: `このクーポンには参拝者の取得記録が残っているため削除できません（取得${result.claimedCount}件・消込済み${result.redeemedCount}件）。参拝者への表示を止める場合は、削除ではなく非公開化（PUT で active: false）を使ってください。`,
          coupon: result.coupon,
        },
        { status: 409 },
      );
    }
    const summary = `クーポンを削除しました（${result.coupon.exhibitorName}：「${result.coupon.title}」）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'delete',
      target: `coupons/${couponId}`,
      summary,
    });
    return NextResponse.json({
      deleted: true,
      coupon: result.coupon,
      summary,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの削除に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
