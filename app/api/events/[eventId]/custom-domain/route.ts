// app/api/events/[eventId]/custom-domain/route.ts
// 特設サイトの独自ドメイン申請（主催者本人だけ）。
// 正は本家（push-taro.com）の customDomains レジストリで、この API は
// lib/custom-domain-server.ts 経由で本家受付（/api/custom-domains）へ
// 中継し、結果をイベントの siteSettings.customDomain にミラー保存する
// （表示専用。開くたびに本家へ照会して最新の状態に合わせる）。
//
// GET    → 現在の状態（ミラーが無ければ domain: null）
// POST   { hostname } → 申請（特設サイトが有効なイベントだけ）
// DELETE → 解除（ミラーは disabled として残す）
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import type { SiteCustomDomain } from '@/lib/event-site';
import {
  isReservedHostname,
  isValidHostname,
  normalizeHostname,
  type CustomDomainInfo,
} from '@/lib/custom-domain';
import {
  applyCustomDomainToHonke,
  fetchCustomDomainFromHonke,
  removeCustomDomainFromHonke,
} from '@/lib/custom-domain-server';

export const dynamic = 'force-dynamic';

import type { EventConfig } from '@/lib/event';

/** 本家から得た状態をミラーへ写す（変わっていなければ何もしない）。 */
async function syncMirror(
  eventId: string,
  event: EventConfig,
  mirror: SiteCustomDomain | null,
): Promise<void> {
  const current = event.siteSettings.customDomain;
  if (
    current?.hostname === mirror?.hostname &&
    current?.status === mirror?.status
  ) {
    return;
  }
  try {
    await updateEvent(eventId, {
      siteSettings: { ...event.siteSettings, customDomain: mirror },
    });
  } catch (error) {
    // ミラー保存の失敗で申請フロー自体は止めない（次回表示時に再同期する）
    console.error('[custom-domain] ミラー保存に失敗:', error);
  }
}

function mirrorAsDomain(mirror: SiteCustomDomain): CustomDomainInfo {
  return {
    hostname: mirror.hostname,
    product: 'hatsumode',
    siteId: null,
    status: mirror.status,
    ownerUid: null,
    apiStatus: null,
    dnsRecords: [],
    lastError: null,
    lastCheckedAt: null,
    verifiedAt: null,
    createdAt: null,
    updatedAt: null,
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const mirror = guard.event.siteSettings.customDomain;
  if (!mirror) {
    return NextResponse.json({
      domain: null,
      siteEnabled: guard.event.siteEnabled,
    });
  }

  const result = await fetchCustomDomainFromHonke(mirror.hostname);
  if (result.ok) {
    if (result.domain.status) {
      await syncMirror(eventId, guard.event, {
        hostname: result.domain.hostname,
        status: result.domain.status,
      });
    }
    return NextResponse.json({
      domain: result.domain,
      siteEnabled: guard.event.siteEnabled,
    });
  }
  if (result.status === 404) {
    // 本家に登録が無いミラーは古い情報なので消す
    await syncMirror(eventId, guard.event, null);
    return NextResponse.json({
      domain: null,
      siteEnabled: guard.event.siteEnabled,
    });
  }
  // 本家へ届かない・未設定のときはミラーの状態だけ返す（stale 明示）
  return NextResponse.json({
    domain: mirrorAsDomain(mirror),
    siteEnabled: guard.event.siteEnabled,
    stale: true,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  if (!guard.event.siteEnabled) {
    return NextResponse.json(
      { error: '特設サイトが有効なイベントでのみ申請できます' },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  const hostname =
    typeof body.hostname === 'string' ? normalizeHostname(body.hostname) : null;
  if (!hostname || !isValidHostname(hostname)) {
    return NextResponse.json(
      { error: 'ドメインの形式が正しくありません（例: example.com）' },
      { status: 400 },
    );
  }
  if (isReservedHostname(hostname)) {
    return NextResponse.json(
      { error: 'push-taro.com のドメインは登録できません' },
      { status: 400 },
    );
  }

  const result = await applyCustomDomainToHonke({
    siteId: eventId,
    hostname,
    ownerUid: guard.uid,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  await syncMirror(eventId, guard.event, {
    hostname: result.domain.hostname,
    status: result.domain.status ?? 'pending',
  });
  return NextResponse.json({ domain: result.domain });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const mirror = guard.event.siteSettings.customDomain;
  if (!mirror) {
    return NextResponse.json(
      { error: '申請中のドメインがありません' },
      { status: 404 },
    );
  }

  const result = await removeCustomDomainFromHonke(mirror.hostname);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  await syncMirror(eventId, guard.event, {
    hostname: mirror.hostname,
    status: 'disabled',
  });
  return NextResponse.json({ ok: true, apiDeleted: result.apiDeleted });
}
