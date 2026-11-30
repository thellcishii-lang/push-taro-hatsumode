// app/api/events/[eventId]/shop-ad/route.ts
// 広告枠の自店向け状態取得（GET）と広告内容の保存＝申請（PUT）。
// 実行できるのは出店者セッションだけ（自店分のみ）。
// GET: イベントの広告設定・入金状態・自店の広告（掲載版／申請版）を返す。
// PUT: 内容を検証して「申請中（pending）」として保存する。掲載中（live）
// は主催者が承認するまで変わらない。クーポンも広告内容の一部として
// 同じ作法で扱う（lib/event-ads.ts）。
// 料金 0（無料）の間は課金を一切見ず、承認だけで掲載される。有料の間は
// 主催者の入金確認が必要（入金確認は主催者コンソールの広告管理で行う）。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import { getEvent } from '@/lib/event-store';
import {
  getAdPlacement,
  getShopAd,
  isAdEligible,
  isAdPaidForStatus,
  isAdsOptionEnabledForEvent,
  submitShopAd,
  validateAdContentInput,
} from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

async function sessionExhibitor(request: Request, eventId: string) {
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
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  const { exhibitor } = session;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  // 契約側の広告オプションが無効な間は、広告枠自体が無いものとして返す
  // （enabled=false になり、出店者画面の広告セクションは出ない）。
  const adsOptionEnabled = await isAdsOptionEnabledForEvent(event);
  const [ad, placement] = await Promise.all([
    getShopAd(eventId, exhibitor.id),
    getAdPlacement(eventId, exhibitor.id),
  ]);
  const eligible =
    adsOptionEnabled &&
    isAdEligible({
      adsEnabled: event.adsEnabled,
      adsPrice: event.adsPrice,
      paymentStatus: placement?.status ?? null,
    });

  return NextResponse.json({
    // イベントの広告設定（オプション無効の間は無効として返す）
    enabled: adsOptionEnabled && event.adsEnabled,
    adsOptionEnabled,
    price: event.adsPrice,
    slots: event.adsSlots,
    // 料金 0: 課金なしで承認だけで掲載される
    freeMode: adsOptionEnabled && event.adsEnabled && event.adsPrice === 0,
    // 自店の入金状態（未確認なら status は null）
    status: placement?.status ?? null,
    paid: placement ? isAdPaidForStatus(placement.status) : false,
    paidAt: placement?.paidAt ?? null,
    // 掲載可否（算出済み: 承認済みの掲載版があり、これが true なら公開中）
    eligible,
    published: eligible && ad.live !== null,
    // 自店の広告（掲載版・申請版・却下履歴）
    ad,
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  const { exhibitor } = session;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'イベントが見つかりません' },
      { status: 404 },
    );
  }
  if (!event.adsEnabled) {
    return NextResponse.json(
      { error: 'このイベントでは広告を受け付けていません' },
      { status: 403 },
    );
  }
  if (!(await isAdsOptionEnabledForEvent(event))) {
    return NextResponse.json(
      { error: 'この契約では広告オプションが有効になっていません' },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const validation = validateAdContentInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const result = await submitShopAd(eventId, exhibitor.id, validation.value);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({ ok: true, ad: result.ad });
}
