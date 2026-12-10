// app/api/events/[eventId]/coupons/[couponId]/reject/route.ts
// 主催者向け: お店が投稿した認証待ちクーポンの却下（投稿の削除）。
// 削除は lib の deleteCoupon を通すため、取得記録が残っている
// クーポンは 409 で断られる（認証待ちのクーポンに取得記録は
// 原則ないが、鉄則は共通にしておく）。
// 認証待ちでないクーポンには 409 を返す（通常のクーポンは対象外）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { deleteCoupon, getCoupon } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const coupon = await getCoupon(eventId, couponId);
  if (!coupon) {
    return NextResponse.json(
      { error: 'クーポンが見つかりません' },
      { status: 404 },
    );
  }
  if (!coupon.pendingApproval) {
    return NextResponse.json(
      { error: 'このクーポンは認証待ちではありません' },
      { status: 409 },
    );
  }

  const result = await deleteCoupon(eventId, couponId);
  if (!result.ok) {
    if (result.reason === 'not-found') {
      return NextResponse.json(
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      );
    }
    return NextResponse.json(
      {
        error:
          '参拝者の取得記録が残っているクーポンは却下（削除）できません',
      },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
