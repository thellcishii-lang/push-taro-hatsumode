// app/api/events/[eventId]/coupons/[couponId]/route.ts
// 主催者向け: クーポン1件の変更。保存は AI編集 API と同じ
// lib/event-coupon.ts の updateCoupon を通す（翻訳の作り直し・
// 画像URLの検証はそちら側）。管理画面にクーポン編集フォームは
// 無かったため、画像の差し替え・取り外しの受け口として新設した
// （項目は AI編集 PUT と揃える）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { getCoupon, updateCoupon } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const existing = await getCoupon(eventId, couponId);
  if (!existing) {
    return NextResponse.json(
      { error: 'クーポンが見つかりません' },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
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
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      );
    }
    return NextResponse.json({ coupon });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'クーポンの変更に失敗しました',
      },
      { status: 400 },
    );
  }
}
