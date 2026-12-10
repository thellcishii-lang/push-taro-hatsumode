// app/api/ai/v1/me/coupons/route.ts
// 出店者・広告主の自分専用キー: 自分のクーポンの取得・作成。
// 扱えるのはキーが指す出店者本人のクーポンだけ（他社のクーポンは
// 一覧に出さないし、作成時の exhibitorId はキーから決まる）。
// 作成の投稿可否・認証待ちの判定は、出店者画面の作成（PR #112）と
// 同じ lib/event-coupon.ts の evaluateShopCouponSubmission が正本:
// - 仕組み全体がオフなら作成できない（403）
// - 方式「そのまま公開」は即公開、「認証オン」「課金」は主催者の
//   認証待ち（pendingApproval）として作る
// - 方式「課金」はクーポン課金の対象（couponPaid）のお店だけ
// 件数上限は createCoupon 側のチェック（イベント全体の契約枠）を
// そのまま通す。画像は先に POST /api/ai/v1/me/images でアップロード
// し、返った URL を imageUrl に設定する（主催者キー側と同じ流れ）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  createCoupon,
  evaluateShopCouponSubmission,
  listCoupons,
} from '@/lib/event-coupon';
import { DEFAULT_COUPON_SETTINGS } from '@/lib/event';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor, event } = guard;
  const allCoupons = await listCoupons(eventId);
  // 自分のクーポンだけを返す（認証待ちのものも含む。本人には見える）。
  const coupons = allCoupons.filter(
    (coupon) => coupon.exhibitorId === exhibitor.id,
  );
  return NextResponse.json({
    coupons,
    // 作成の出し分け・説明用: イベントのクーポン設定と、自分が
    // クーポン課金の対象かどうか（出店者画面の GET と同じ返し方）。
    couponSettings: event.couponSettings ?? DEFAULT_COUPON_SETTINGS,
    couponPaid: exhibitor.couponPaid,
  });
}

export async function POST(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor, event } = guard;

  // 投稿方式の判定は出店者画面と共通の純粋関数（正本は lib 側）。
  const decision = evaluateShopCouponSubmission(
    event.couponSettings ?? DEFAULT_COUPON_SETTINGS,
    exhibitor,
  );
  if (!decision.allowed) {
    return NextResponse.json(
      {
        error:
          decision.reason === 'coupons-disabled'
            ? 'このイベントではクーポンの投稿を受け付けていません'
            : 'クーポンの投稿は、クーポン課金の対象のお店だけができます',
      },
      { status: 403 },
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
  const title = typeof body.title === 'string' ? body.title : '';
  if (!title.trim()) {
    return NextResponse.json(
      { error: 'クーポンのタイトルが必要です' },
      { status: 400 },
    );
  }

  try {
    const coupon = await createCoupon(eventId, {
      exhibitorId: exhibitor.id,
      title,
      description:
        typeof body.description === 'string' ? body.description : undefined,
      keywords: Array.isArray(body.keywords)
        ? body.keywords.filter((k): k is string => typeof k === 'string')
        : undefined,
      imageUrl:
        typeof body.imageUrl === 'string' || body.imageUrl === null
          ? (body.imageUrl as string | null)
          : undefined,
      pendingApproval: decision.pendingApproval,
    });
    const summary = coupon.pendingApproval
      ? `自分のクーポンを作成しました（「${coupon.title}」・主催者の認証待ち）`
      : `自分のクーポンを作成しました（「${coupon.title}」・公開中）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'coupons',
      summary,
    });
    return NextResponse.json({ coupon, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'クーポンの作成に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
