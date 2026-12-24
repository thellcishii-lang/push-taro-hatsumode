// app/api/events/[eventId]/exhibitor-ai-keys/route.ts
// 出店者・広告主の自分専用AIキー: 自分の画面（消込画面）からの
// 発行・一覧。実行できるのは出店者セッションだけ（自分の分のみ）。
// キーの平文は発行直後のレスポンスで一度だけ返す（再表示できない）。
// 権限は自分のレコードだけに限定される（lib/exhibitor-ai-key.ts）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { getRequestAuth } from '@/lib/event-auth';
import { getExhibitor, type EventExhibitor } from '@/lib/event-coupon';
import { parseAiEditKeyLabel } from '@/lib/event-ai-edit';
import {
  issueExhibitorAiKey,
  listExhibitorAiKeys,
} from '@/lib/exhibitor-ai-key';

export const dynamic = 'force-dynamic';

async function sessionExhibitor(
  request: Request,
  eventId: string,
): Promise<{ exhibitor: EventExhibitor } | { error: NextResponse }> {
  const auth = await getRequestAuth(request);
  if (!auth) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  if (!auth.exhibitor || auth.exhibitor.eventId !== eventId) {
    return {
      error: NextResponse.json(
        { error: 'このイベントの出店者として登録されていません' },
        { status: 403 },
      ),
    };
  }
  const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
  if (!exhibitor) {
    return {
      error: NextResponse.json(
        { error: 'このイベントの出店者として登録されていません' },
        { status: 403 },
      ),
    };
  }
  return { exhibitor };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  const keys = await listExhibitorAiKeys(db, eventId, session.exhibitor.id);
  return NextResponse.json({ keys });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // ラベル無しの発行も許可する（形式エラーにはしない）
    body = {};
  }
  const parsed = parseAiEditKeyLabel(body.label);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const material = await issueExhibitorAiKey(
    db,
    eventId,
    session.exhibitor.id,
    parsed.label,
  );
  // 画面へ返すのは、1回限り・24時間期限の連携URL用トークンと、
  // 接続メッセージ用のキー平文（＋メッセージに明示する自分のID）。
  // どちらも発行直後のこの応答でだけ返し、保存はハッシュ／暗号文
  // のみ（再表示はできない）。連携URLを開けないAIには、接続
  // メッセージを貼って渡せる。
  return NextResponse.json(
    {
      keyId: material.keyId,
      key: material.key,
      connectToken: material.connectToken.token,
      eventId,
      exhibitorId: session.exhibitor.id,
    },
    { status: 201 },
  );
}
