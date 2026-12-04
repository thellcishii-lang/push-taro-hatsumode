// app/api/events/[eventId]/site-seo/route.ts
// 特設サイトの SEO 設定（タイトル・ディスクリプション・キーワード）の
// 取得・保存（主催者本人だけ）。法務情報と同じく、サイト設定一式の
// PUT とは分け、seo だけを差し替える。
// 保存先はイベントドキュメントの siteSettings.seo。
// 検証は lib/event-site.ts の normalizeSiteSeo。
// GET は保存値（未編集の項目は null）に加えて、自動生成の既定値
// （defaults）も返す。管理画面は未編集の項目に defaults の文面を
// 「自動で入っている文面」として表示する。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import {
  defaultSiteSeo,
  normalizeSiteSeo,
  type SiteSeo,
} from '@/lib/event-site';

export const dynamic = 'force-dynamic';

interface SiteSeoResponse {
  seo: SiteSeo;
  defaults: { title: string; description: string; keywords: string };
}

function buildResponse(
  event: {
    name: string;
    startDate: string;
    endDate: string;
    siteSettings: { mapAddress: string; seo: SiteSeo };
  },
  seo: SiteSeo,
): SiteSeoResponse {
  return {
    seo,
    defaults: defaultSiteSeo({
      eventName: event.name,
      mapAddress: event.siteSettings.mapAddress,
      startDate: event.startDate,
      endDate: event.endDate,
    }),
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json(
    buildResponse(guard.event, guard.event.siteSettings.seo),
  );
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

  let seo: SiteSeo;
  try {
    seo = normalizeSiteSeo(body.seo);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力内容が不正です' },
      { status: 400 },
    );
  }

  try {
    await updateEvent(eventId, {
      siteSettings: { ...guard.event.siteSettings, seo },
    });
  } catch (error) {
    console.error('[site-seo] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'SEO設定の保存に失敗しました' },
      { status: 500 },
    );
  }
  return NextResponse.json(buildResponse(guard.event, seo));
}
