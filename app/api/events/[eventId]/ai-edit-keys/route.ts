// app/api/events/[eventId]/ai-edit-keys/route.ts
// AI編集キーの発行と一覧（主催者）。
// このキーは、主催者自身の AI が AI側 API（/api/ai/v1/...）を叩くための
// 認証情報。平文は発行時（POST）のレスポンスで一度だけ返し、
// GET ではメタ情報（ラベル・発行日時・最終利用・失効状態）だけを返す
// （平文・ハッシュは絶対に返さない）。保存はハッシュのみ
// （lib/event-ai-edit.ts。SNS 投稿キューキーと同じ方式）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import {
  issueAiEditKey,
  listAiEditKeys,
  parseAiEditKeyLabel,
} from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // ラベルなしの発行も許可するため、本文が無くてもエラーにしない
    body = {};
  }
  const parsed = parseAiEditKeyLabel(body.label);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const material = await issueAiEditKey(db, eventId, parsed.label);
  // 画面へ返すのは、1回限り・24時間期限の連携URL用トークンと、
  // 接続メッセージ用のキー平文。どちらも発行直後のこの応答でだけ
  // 返し、保存はハッシュ／暗号文のみ（再表示はできない）。
  // 連携URLを開けないAIには、接続メッセージを貼って渡せる。
  return NextResponse.json({
    ok: true,
    keyId: material.keyId,
    key: material.key,
    connectToken: material.connectToken.token,
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const keys = await listAiEditKeys(db, eventId);
  return NextResponse.json({ keys });
}
