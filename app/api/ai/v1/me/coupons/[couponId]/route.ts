// app/api/ai/v1/me/coupons/[couponId]/route.ts
// 出店者・広告主の自分専用キー: 自分のクーポン1件の変更・削除。
// 対象はキーが指す出店者本人のクーポンだけ。他社のクーポンは
// 存在自体を隠して 404 にする（出店者画面の [couponId] と同じ作法）。
// 変更できるのはタイトル・説明・キーワード・画像だけ。公開状態
// （active）と認証待ち状態（pendingApproval）は主催者の担当で、
// ここでは変えない（公開中のものは公開中のまま、認証待ちのものは
// 認証待ちのまま。出店者画面の PATCH と同じ）。
// imageUrl は https の URL 文字列（設定）か null（画像を外す）。
// 省略すれば変更しない（主催者キー側のクーポン編集と同じ意味づけ）。
// 削除は lib の deleteCoupon の鉄則どおり、参拝者の取得記録が
// 残っているクーポンは 409 で断る。削除は取り消せないため、
// ガイドの確認ルール（内容を提示して明示的な承認がある場合だけ
// 呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  deleteCoupon,
  getCoupon,
  updateCoupon,
  type EventCoupon,
  type EventExhibitor,
} from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

/** 自分のクーポンだけを引く。他社・不存在はどちらも 404 に倒す。 */
async function requireOwnCoupon(
  eventId: string,
  exhibitor: EventExhibitor,
  couponId: string,
): Promise<{ coupon: EventCoupon } | { error: NextResponse }> {
  const coupon = await getCoupon(eventId, couponId);
  if (!coupon || coupon.exhibitorId !== exhibitor.id) {
    return {
      error: NextResponse.json(
        {
          error:
            'そのクーポンは見つかりません。先に自分のクーポン一覧（GET /api/ai/v1/me/coupons）を取得して、idを確認してください。',
        },
        { status: 404 },
      ),
    };
  }
  return { coupon };
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ couponId: string }> },
) {
  const { couponId } = await params;
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor } = guard;

  const own = await requireOwnCoupon(eventId, exhibitor, couponId);
  if ('error' in own) return own.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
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
    const coupon = await updateCoupon(eventId, couponId, input);
    if (!coupon) {
      return NextResponse.json(
        { error: 'そのクーポンは見つかりません。' },
        { status: 404 },
      );
    }
    const summary = `自分のクーポンを変更しました（「${coupon.title}」・${coupon.pendingApproval ? '主催者の認証待ち' : '公開中'}）`;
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
  { params }: { params: Promise<{ couponId: string }> },
) {
  const { couponId } = await params;
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor } = guard;

  const own = await requireOwnCoupon(eventId, exhibitor, couponId);
  if ('error' in own) return own.error;

  try {
    const result = await deleteCoupon(eventId, couponId);
    if (!result.ok && result.reason === 'not-found') {
      return NextResponse.json(
        { error: 'そのクーポンは見つかりません。' },
        { status: 404 },
      );
    }
    if (!result.ok) {
      // 取得記録が残っているクーポンは履歴保護のため削除できない。
      // 公開・非公開の切り替えは主催者の担当なので、非公開化は
      // 主催者への依頼を案内する（出店者画面の削除と同じ）。
      return NextResponse.json(
        {
          error: `このクーポンには参拝者の取得記録が残っているため削除できません（取得${result.claimedCount}件・消込済み${result.redeemedCount}件）。参拝者への表示を止める場合は、主催者に連絡して非公開にしてもらってください。`,
          coupon: result.coupon,
        },
        { status: 409 },
      );
    }
    const summary = `自分のクーポンを削除しました（「${result.coupon.title}」）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'delete',
      target: `coupons/${couponId}`,
      summary,
    });
    return NextResponse.json({ deleted: true, coupon: result.coupon, summary });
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
