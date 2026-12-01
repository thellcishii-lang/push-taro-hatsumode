// app/api/ai/v1/events/[eventId]/theme/route.ts
// AI編集: お題（参加者投稿のテーマ設定）の取得・変更。
// お題の設定の実体はサイト設定（siteSettings.theme）。保存は
// 管理画面と同じ検証（normalizeSiteSettings）を通して updateEvent で行う。
// 参加者の投稿そのものの削除は扱わない。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import { normalizeSiteSettings } from '@/lib/event-site';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json({ theme: guard.event.siteSettings.theme });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const current = guard.event.siteSettings;
  const themeInput = {
    enabled:
      typeof body.enabled === 'boolean' ? body.enabled : current.theme.enabled,
    title: typeof body.title === 'string' ? body.title : current.theme.title,
  };

  let siteSettings;
  try {
    siteSettings = normalizeSiteSettings({ ...current, theme: themeInput });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '入力内容が不正です。内容を直して再送してください。',
      },
      { status: 400 },
    );
  }

  try {
    await updateEvent(eventId, {
      siteEnabled: guard.event.siteEnabled,
      siteSettings,
    });
  } catch (error) {
    console.error('[ai/theme] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'お題の保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const theme = siteSettings.theme;
  const summary = theme.enabled
    ? `お題を「${theme.title}」に設定しました`
    : 'お題を無効にしました';
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'theme',
    summary,
  });
  return NextResponse.json({ theme, summary });
}
