// app/api/events/[eventId]/coupons/[couponId]/approve/route.ts
// 主催者向け: お店が投稿した認証待ちクーポンの認証（公開）。
// 認証待ちでないクーポンには 409 を返す（通常のクーポンは対象外）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { getCoupon, updateCoupon } from '@/lib/event-coupon';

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

  try {
    const updated = await updateCoupon(eventId, couponId, {
      pendingApproval: false,
    });
    return NextResponse.json({ coupon: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : '認証に失敗しました',
      },
      { status: 400 },
    );
  }
}
