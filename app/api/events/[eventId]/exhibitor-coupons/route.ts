// app/api/events/[eventId]/exhibitor-coupons/route.ts
// 出店者画面用: 自社のクーポンだけを返す（他社のクーポンは出さない）。
// タイトル・説明文は出店者の言語で返す（作成時の自動翻訳を使用）。
// 取得・消込件数も付ける（効果測定用）。件数は自社の取得記録だけから数える。
// POST は自社クーポンの新規作成。イベントのクーポン設定（全体オンオフ・
// 投稿方式）に従い、認証オン／課金の方式では認証待ちとして作る。
// 方式の判定は lib/event-coupon.ts の evaluateShopCouponSubmission が正本。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import {
  countClaimsByExhibitor,
  createCoupon,
  evaluateShopCouponSubmission,
  getExhibitor,
  listCoupons,
  type EventExhibitor,
} from '@/lib/event-coupon';
import { DEFAULT_COUPON_SETTINGS } from '@/lib/event';
import { getEvent } from '@/lib/event-store';
import { pickLocalizedText } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

async function requireOwnExhibitor(
  request: Request,
  eventId: string,
): Promise<
  | { exhibitor: EventExhibitor }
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
  return { exhibitor };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const own = await requireOwnExhibitor(request, eventId);
  if ('error' in own) return own.error;
  const exhibitor = own.exhibitor;
  const event = await getEvent(eventId);
  const [allCoupons, counts] = await Promise.all([
    listCoupons(eventId),
    countClaimsByExhibitor(eventId, exhibitor.id),
  ]);
  const coupons = allCoupons
    .filter((coupon) => coupon.exhibitorId === exhibitor.id)
    .map((coupon) => ({
      ...coupon,
      claimedCount: counts.get(coupon.id)?.claimedCount ?? 0,
      redeemedCount: counts.get(coupon.id)?.redeemedCount ?? 0,
      title:
        pickLocalizedText(coupon.titleI18n, exhibitor.lang, event?.defaultLocale) ||
        coupon.title,
      description:
        pickLocalizedText(
          coupon.descriptionI18n,
          exhibitor.lang,
          event?.defaultLocale,
        ) || coupon.description,
    }));
  return NextResponse.json({
    coupons,
    // 作成フォームの出し分け用: イベントのクーポン設定と、自分が
    // クーポン課金の対象かどうか。設定の正本はイベントドキュメント。
    couponSettings: event?.couponSettings ?? DEFAULT_COUPON_SETTINGS,
    couponPaid: exhibitor.couponPaid,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const own = await requireOwnExhibitor(request, eventId);
  if ('error' in own) return own.error;
  const exhibitor = own.exhibitor;
  const event = await getEvent(eventId);

  const decision = evaluateShopCouponSubmission(
    event?.couponSettings ?? DEFAULT_COUPON_SETTINGS,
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
      { error: 'リクエスト形式が不正です' },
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
    return NextResponse.json({ coupon }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'クーポンの作成に失敗しました',
      },
      { status: 400 },
    );
  }
}
