// app/api/events/[eventId]/exhibitor-coupons/[couponId]/route.ts
// 出店者本人による自社クーポンの画像変更。変えられるのは imageUrl
// だけ（タイトル・説明・公開状態は主催者と AI編集の担当）。
// 他社のクーポンは存在自体を隠して 404 にする。
// imageUrl は https の URL 文字列（設定）か null（画像を外す）。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import { getCoupon, getExhibitor, updateCoupon } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const auth = await getRequestAuth(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return NextResponse.json(
      { error: 'このイベントの出店者として登録されていません' },
      { status: 403 },
    );
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor) {
    return NextResponse.json(
      { error: 'このイベントの出店者として登録されていません' },
      { status: 403 },
    );
  }
  const coupon = await getCoupon(eventId, couponId);
  if (!coupon || coupon.exhibitorId !== exhibitor.id) {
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
  if (body.imageUrl !== null && typeof body.imageUrl !== 'string') {
    return NextResponse.json(
      { error: 'imageUrl が必要です' },
      { status: 400 },
    );
  }

  try {
    const updated = await updateCoupon(eventId, couponId, {
      imageUrl: body.imageUrl as string | null,
    });
    return NextResponse.json({ coupon: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : '画像の変更に失敗しました',
      },
      { status: 400 },
    );
  }
}
