// app/api/events/[eventId]/site-settings/route.ts
// 特設サイト（本家上の公開ページ）の有効フラグと表示設定の取得・保存
// （主催者本人だけ）。保存先はイベントドキュメントのトップレベル項目
// （siteEnabled / siteSettings）。検証・正規化は lib/event-site.ts の
// 純粋関数に寄せ、updateEvent 経由で保存する。
// siteEnabled は本来は契約・プロビジョニング側が立てるフラグだが、
// v1 では E2E 用に主催者設定からも切り替えられるようにしている。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import {
  normalizeSiteEnabled,
  normalizeSiteSettings,
  type SiteSettings,
} from '@/lib/event-site';

export const dynamic = 'force-dynamic';

interface SiteSettingsResponse {
  siteEnabled: boolean;
  siteSettings: SiteSettings;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const response: SiteSettingsResponse = {
    siteEnabled: guard.event.siteEnabled,
    siteSettings: guard.event.siteSettings,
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

  let response: SiteSettingsResponse;
  try {
    response = {
      siteEnabled: normalizeSiteEnabled(body.siteEnabled),
      siteSettings: normalizeSiteSettings(body.siteSettings),
    };
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力内容が不正です' },
      { status: 400 },
    );
  }

  try {
    await updateEvent(eventId, response);
  } catch (error) {
    console.error('[site-settings] 保存に失敗:', error);
    return NextResponse.json(
      { error: '特設サイト設定の保存に失敗しました' },
      { status: 500 },
    );
  }
  return NextResponse.json(response);
}
