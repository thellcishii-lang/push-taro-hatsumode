// app/api/ai/v1/events/[eventId]/notices/[noticeId]/route.ts
// AI編集: お知らせ1件の文面変更と削除。
// noticeId はサイト設定のお知らせ配列の並び順（0始まり、GET の id）。
// 保存は管理画面と同じ検証（normalizeSiteSettings）を通す。
// 削除は取り消せないため、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import { normalizeSiteSettings } from '@/lib/event-site';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; noticeId: string }> },
) {
  const { eventId, noticeId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = guard.event.siteSettings;
  const index = Number(noticeId);
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= current.notices.length
  ) {
    return NextResponse.json(
      {
        error:
          'そのお知らせは見つかりません。先にお知らせ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const existing = current.notices[index];
  const date =
    typeof body.date === 'string' ? body.date : existing.date;
  const text =
    typeof body.text === 'string' ? body.text : existing.text;

  let siteSettings;
  try {
    siteSettings = normalizeSiteSettings({
      ...current,
      notices: current.notices.map((notice, i) =>
        i === index ? { date, text } : notice,
      ),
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

  const updated = siteSettings.notices[index];
  const summary = `お知らせを変更しました（${updated.date}：${updated.text}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `notices/${noticeId}`,
    summary,
  });
  return NextResponse.json({
    notice: { id: noticeId, ...updated },
    summary,
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; noticeId: string }> },
) {
  const { eventId, noticeId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = guard.event.siteSettings;
  const index = Number(noticeId);
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= current.notices.length
  ) {
    return NextResponse.json(
      {
        error:
          'そのお知らせは見つかりません。先にお知らせ一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }
  const target = current.notices[index];

  let siteSettings;
  try {
    siteSettings = normalizeSiteSettings({
      ...current,
      notices: current.notices.filter((_, i) => i !== index),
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
    console.error('[ai/notices] 削除の保存に失敗:', error);
    return NextResponse.json(
      { error: 'お知らせの削除に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary = `お知らせを削除しました（${target.date}：${target.text}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'delete',
    target: `notices/${noticeId}`,
    summary,
  });
  return NextResponse.json({
    deleted: true,
    notice: { id: noticeId, ...target },
    summary,
  });
}
