// app/api/ai/v1/events/[eventId]/schedule/[entryId]/route.ts
// AI編集: 行事1件の変更と削除。
// 検証・保存・削除は管理画面と同じ lib/event-schedule.ts を通す。
// 削除は取り消せないため、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  deleteScheduleEntry,
  getScheduleEntry,
  updateScheduleEntry,
  validateScheduleEntryInput,
  type ScheduleEntryInput,
} from '@/lib/event-schedule';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string; entryId: string }> },
) {
  const { eventId, entryId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const existing = await getScheduleEntry(eventId, entryId);
  if (!existing) {
    return NextResponse.json(
      {
        error:
          'その行事は見つかりません。先に行事一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  // 送られた項目だけを差し替える（未送信の項目は現在値を維持）。
  const input: ScheduleEntryInput = {
    title: typeof body.title === 'string' ? body.title : existing.title,
    date: typeof body.date === 'string' ? body.date : existing.date,
    startTime:
      typeof body.startTime === 'string' ? body.startTime : existing.startTime,
    endTime:
      body.endTime === null
        ? null
        : typeof body.endTime === 'string'
          ? body.endTime
          : existing.endTime,
    place: typeof body.place === 'string' ? body.place : existing.place,
    note: typeof body.note === 'string' ? body.note : existing.note,
  };
  const validated = validateScheduleEntryInput(input);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  try {
    const entry = await updateScheduleEntry(eventId, entryId, input);
    const summary = `行事を変更しました（${entry.date} ${entry.startTime}：${entry.title}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `schedule/${entryId}`,
      summary,
    });
    return NextResponse.json({ entry, summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '行事の変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; entryId: string }> },
) {
  const { eventId, entryId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const existing = await getScheduleEntry(eventId, entryId);
  if (!existing) {
    return NextResponse.json(
      {
        error:
          'その行事は見つかりません。先に行事一覧を取得して、idを確認してください。',
      },
      { status: 404 },
    );
  }

  try {
    const deleted = await deleteScheduleEntry(eventId, entryId);
    if (!deleted) {
      return NextResponse.json(
        {
          error:
            'その行事は見つかりません。先に行事一覧を取得して、idを確認してください。',
        },
        { status: 404 },
      );
    }
    const summary = `行事を削除しました（${existing.date} ${existing.startTime}：${existing.title}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'delete',
      target: `schedule/${entryId}`,
      summary,
    });
    return NextResponse.json({ deleted: true, entry: existing, summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '行事の削除に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
