// app/api/ai/v1/events/[eventId]/schedule/route.ts
// AI編集: 行事タイムテーブル（events/{eventId}/schedule）の取得・登録。
// 検証・保存は管理画面の schedule API と同じ lib/event-schedule.ts を通す。
// なお特設サイトの「当日の予定」（サイト設定の timetable）は
// site-settings の取得・更新で編集する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  createScheduleEntry,
  listScheduleEntries,
  validateScheduleEntryInput,
  type ScheduleEntryInput,
} from '@/lib/event-schedule';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

function readInput(body: Record<string, unknown>): ScheduleEntryInput {
  return {
    title: typeof body.title === 'string' ? body.title : '',
    date: typeof body.date === 'string' ? body.date : '',
    startTime: typeof body.startTime === 'string' ? body.startTime : '',
    endTime: typeof body.endTime === 'string' ? body.endTime : null,
    place: typeof body.place === 'string' ? body.place : '',
    note: typeof body.note === 'string' ? body.note : '',
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const entries = await listScheduleEntries(eventId);
  return NextResponse.json({ entries });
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
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const input = readInput(body);
  const validated = validateScheduleEntryInput(input);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  try {
    const entry = await createScheduleEntry(eventId, input);
    const summary = `行事を追加しました（${entry.date} ${entry.startTime}：${entry.title}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'schedule',
      summary,
    });
    return NextResponse.json({ entry, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '行事の登録に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
