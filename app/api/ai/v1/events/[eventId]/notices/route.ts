// app/api/ai/v1/events/[eventId]/notices/route.ts
// AI編集: 特設サイトのお知らせ（告知）の取得・追加。
// お知らせの実体はサイト設定（siteSettings.notices）の配列で、
// ID を持たないため、AI向けには並び順の番号（0始まり）を id として返す。
// 保存は管理画面と同じ検証（normalizeSiteSettings）を通して
// updateEvent で行う。削除は v1 では扱わない（管理画面だけ）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import {
  normalizeSiteSettings,
  type SiteNotice,
} from '@/lib/event-site';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

function withIds(notices: SiteNotice[]) {
  return notices.map((notice, index) => ({ id: String(index), ...notice }));
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json({
    notices: withIds(guard.event.siteSettings.notices),
  });
}

export async function POST(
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
  const date = typeof body.date === 'string' ? body.date : '';
  const text = typeof body.text === 'string' ? body.text : '';

  const current = guard.event.siteSettings;
  let siteSettings;
  try {
    siteSettings = normalizeSiteSettings({
      ...current,
      notices: [...current.notices, { date, text }],
    });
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
    console.error('[ai/notices] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'お知らせの保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const added = siteSettings.notices[siteSettings.notices.length - 1];
  const summary = `お知らせを追加しました（${added.date}：${added.text}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'create',
    target: 'notices',
    summary,
  });
  return NextResponse.json(
    { notices: withIds(siteSettings.notices), summary },
    { status: 201 },
  );
}
