// app/api/events/[eventId]/site-legal/route.ts
// 特設サイトの法務情報（利用規約・プライバシーポリシー・FAQ・特商法）の
// 取得・保存（主催者本人だけ）。項目ごとに個別保存する前提のため、
// サイト設定一式の PUT とは分け、legal だけを差し替える。
// 保存先はイベントドキュメントの siteSettings.legal。
// 検証は lib/event-site.ts の normalizeSiteLegal（特商法は電話番号必須）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import { normalizeSiteLegal, type SiteLegal } from '@/lib/event-site';

export const dynamic = 'force-dynamic';

interface SiteLegalResponse {
  legal: SiteLegal;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const response: SiteLegalResponse = {
    legal: guard.event.siteSettings.legal,
  };
  return NextResponse.json(response);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  let legal: SiteLegal;
  try {
    legal = normalizeSiteLegal(body.legal);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力内容が不正です' },
      { status: 400 },
    );
  }

  try {
    await updateEvent(eventId, {
      siteSettings: { ...guard.event.siteSettings, legal },
    });
  } catch (error) {
    console.error('[site-legal] 保存に失敗:', error);
    return NextResponse.json(
      { error: '法務情報の保存に失敗しました' },
      { status: 500 },
    );
  }
  const response: SiteLegalResponse = { legal };
  return NextResponse.json(response);
}
