// app/api/ai/v1/me/ad/route.ts
// 広告主の自分専用キー: 自分の広告の取得と、下書き（申請中の版）の保存。
// PUT で作れるのは「申請中（pending）」の版だけ。掲載中（live）は
// 主催者が管理画面で承認するまで変わらず、有料の間は主催者の入金確認も
// そろって初めて掲載される（承認・入金確認は主催者だけの操作で、
// このキーでは一切できない）。そのため下書きの保存自体は公開に
// 直結せず、確認カード必須の対象にはしていない（ガイドに明記）。
// 出店者（kind 'shop'）の広告は従来どおり出店者画面で編集するため、
// このエンドポイントは広告主専用にする。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import type { EventConfig } from '@/lib/event';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  adStatusOf,
  getAdPlacement,
  getShopAd,
  isAdEligible,
  isAdsOptionEnabledForEvent,
  submitShopAd,
  validateAdContentInput,
} from '@/lib/event-ads';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

const SHOP_ONLY_ERROR =
  'このエンドポイントは広告主専用です。出店者の広告は、出店者画面（消込画面）の広告セクションで編集してください。';

async function adState(guard: {
  eventId: string;
  event: EventConfig;
  exhibitor: { id: string };
}) {
  const { eventId, event, exhibitor } = guard;
  const [ad, placement, adsOptionEnabled] = await Promise.all([
    getShopAd(eventId, exhibitor.id),
    getAdPlacement(eventId, exhibitor.id),
    isAdsOptionEnabledForEvent(event),
  ]);
  const eligible =
    adsOptionEnabled &&
    isAdEligible({
      adsEnabled: event.adsEnabled,
      adsPrice: event.adsPrice,
      paymentStatus: placement?.status ?? null,
    });
  return {
    ad,
    status: adStatusOf(ad),
    published: eligible && ad.live !== null,
    paid: placement ? placement.status === 'active' || placement.status === 'past_due' : false,
    adsEnabled: adsOptionEnabled && event.adsEnabled,
    price: event.adsPrice,
  };
}

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  if (guard.exhibitor.kind !== 'advertiser') {
    return NextResponse.json({ error: SHOP_ONLY_ERROR }, { status: 403 });
  }
  const state = await adState(guard);
  return NextResponse.json(state);
}

export async function PUT(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  if (guard.exhibitor.kind !== 'advertiser') {
    return NextResponse.json({ error: SHOP_ONLY_ERROR }, { status: 403 });
  }
  const { eventId, exhibitor } = guard;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const validated = validateAdContentInput(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const result = await submitShopAd(eventId, exhibitor.id, validated.value);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const summary = `広告の下書き（申請中）を保存しました（「${validated.value.title}」）。掲載には主催者の承認が必要です。`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `exhibitors/${exhibitor.id}/ad`,
    summary,
  });
  const state = await adState(guard);
  return NextResponse.json({ ...state, summary });
}
