// app/api/ai/v1/events/[eventId]/push/send/route.ts
// AI編集: プッシュの即時送信。
// 管理画面の即時配信とまったく同じ経路
// （createCampaignRecord(kind='instant') → executeCampaign）をそのまま使う。
// 言語別の文面・トピック振り分け・購読者数の記録もすべて lib 側の共通処理。
// 送信は取り消せないため、このエンドポイントはガイドの確認ルール
// （内容を確認カードとして提示し、主催者が明示的に承認した場合だけ呼ぶ）
// を守る前提で用意する。添付ファイルは AI からは扱わない
// （管理画面でアップロードするもの）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  createCampaignRecord,
  executeCampaign,
  getCampaign,
  jstDateTimeString,
} from '@/lib/event-push';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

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
  const title = typeof body.title === 'string' ? body.title : '';
  const pushBody = typeof body.body === 'string' ? body.body : '';
  if (!title.trim() || !pushBody.trim()) {
    return NextResponse.json(
      { error: 'タイトルと本文が必要です。両方を入力して再送してください。' },
      { status: 400 },
    );
  }

  try {
    // 即時配信: レコードを作ってその場で実行する（管理画面と同じ手順）
    const campaign = await createCampaignRecord(eventId, {
      title,
      body: pushBody,
      kind: 'instant',
      scheduledAt: jstDateTimeString(new Date()),
      ownerUid: guard.event.ownerUid,
    });
    const result = await executeCampaign(eventId, campaign.id);
    const executed = await getCampaign(eventId, campaign.id);
    if (!result.sent) {
      return NextResponse.json(
        {
          error: `配信に失敗しました: ${result.reason}`,
          campaign: executed,
        },
        { status: 502 },
      );
    }
    const summary = `プッシュを即時送信しました（「${executed?.title ?? campaign.title}」・送信時点の購読者${result.sentCount}人）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'send',
      target: 'push',
      summary,
    });
    return NextResponse.json({ campaign: executed, summary }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'プッシュの送信に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
