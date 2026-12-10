// app/api/events/[eventId]/exhibitor-coupons/[couponId]/route.ts
// 出店者本人による自社クーポンの編集（PATCH）と削除（DELETE）。
// 編集できるのはタイトル・説明・キーワード・画像（公開状態と認証待ち
// 状態は主催者の担当で、ここでは変えられない）。
// 他社のクーポンは存在自体を隠して 404 にする。
// imageUrl は https の URL 文字列（設定）か null（画像を外す）。
// 削除は lib の deleteCoupon の鉄則どおり、参拝者の取得記録が残って
// いるクーポンは 409 で断る（その場合は主催者に非公開化を頼む）。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import {
  deleteCoupon,
  getCoupon,
  getExhibitor,
  updateCoupon,
  type EventCoupon,
  type EventExhibitor,
} from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

async function requireOwnCoupon(
  request: Request,
  eventId: string,
  couponId: string,
): Promise<
  | { exhibitor: EventExhibitor; coupon: EventCoupon }
  | { error: NextResponse }
> {
  const auth = await getRequestAuth(request);
  if (!auth) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return {
      error: NextResponse.json(
        { error: 'このイベントの出店者として登録されていません' },
        { status: 403 },
      ),
    };
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor) {
    return {
      error: NextResponse.json(
        { error: 'このイベントの出店者として登録されていません' },
        { status: 403 },
      ),
    };
  }
  const coupon = await getCoupon(eventId, couponId);
  if (!coupon || coupon.exhibitorId !== exhibitor.id) {
    return {
      error: NextResponse.json(
        { error: 'クーポンが見つかりません' },
        { status: 404 },
      ),
    };
  }
  return { exhibitor, coupon };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const own = await requireOwnCoupon(request, eventId, couponId);
  if ('error' in own) return own.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  const hasImageUrl = body.imageUrl !== undefined;
  if (
    hasImageUrl &&
    body.imageUrl !== null &&
    typeof body.imageUrl !== 'string'
  ) {
    return NextResponse.json(
      { error: 'imageUrl の形式が不正です' },
      { status: 400 },
    );
  }
  const input = {
    title: typeof body.title === 'string' ? body.title : undefined,
    description:
      typeof body.description === 'string' ? body.description : undefined,
    keywords: Array.isArray(body.keywords)
      ? body.keywords.filter((k): k is string => typeof k === 'string')
      : undefined,
    imageUrl: hasImageUrl ? (body.imageUrl as string | null) : undefined,
  };
  if (
    input.title === undefined &&
    input.description === undefined &&
    input.keywords === undefined &&
    input.imageUrl === undefined
  ) {
    return NextResponse.json(
      { error: '変更項目がありません' },
      { status: 400 },
    );
  }

  try {
    const updated = await updateCoupon(eventId, couponId, input);
    return NextResponse.json({ coupon: updated });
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

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; couponId: string }> },
) {
  const { eventId, couponId } = await params;
  const own = await requireOwnCoupon(request, eventId, couponId);
  if ('error' in own) return own.error;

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
          '参拝者の取得記録が残っているクーポンは削除できません。主催者に連絡して非公開にしてもらってください',
      },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
