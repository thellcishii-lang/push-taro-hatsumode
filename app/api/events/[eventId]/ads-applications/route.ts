// app/api/events/[eventId]/ads-applications/route.ts
// 広告主応募の受付と一覧。
// POST: 特設サイト（本家）の「広告掲載について」フォームからの申し込み。
// 認証なしの公開口だが、応募フォームがオン（adsApplicationEnabled）の
// イベントだけ受け付ける（オフなら 404）。IP 単位のレート制限付き。
// 処理本体は lib/ads-applications.ts。
// GET: 広告管理の申し込み一覧。イベント所有者だけ。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { enforceRateLimit } from '@/lib/rate-limit';
import { ExhibitorAccessError } from '@/lib/exhibitor-access';
import {
  AdsApplicationError,
  listAdsApplications,
  submitAdsApplication,
  validateAdsApplicationInput,
} from '@/lib/ads-applications';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const validated = validateAdsApplicationInput(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  const retryAfter = await enforceRateLimit(
    request,
    `ads-application:${eventId}`,
    5,
    60 * 60 * 1000,
  );
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: '送信が集中しています。しばらくしてからお試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  try {
    await submitAdsApplication(eventId, validated.input);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AdsApplicationError || error instanceof ExhibitorAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('[ads-applications] submit failed:', error);
    return NextResponse.json(
      { error: '申し込みの受付に失敗しました' },
      { status: 500 },
    );
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const applications = await listAdsApplications(eventId);
  return NextResponse.json({ applications });
}
