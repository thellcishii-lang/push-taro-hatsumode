// app/api/ai/v1/me/route.ts
// 出店者・広告主の自分専用キー: キーだけで自分の所属を返す発見入口。
// キーが指す出店者本人（イベント・種類・名前）と、そのキーでできる
// ことの範囲だけを返す。他の出店者やイベント設定は一切出さない。
import { NextResponse } from 'next/server';
import { requireExhibitorAiKey } from '@/lib/event-auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { exhibitor, event } = guard;
  return NextResponse.json({
    event: { id: guard.eventId, name: event.name },
    exhibitor: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
    },
    // このキーでできること（自分のレコードだけ）。
    // クーポンの作成・編集は出店者画面で行うため、AIでは扱わない。
    scope:
      exhibitor.kind === 'advertiser'
        ? ['profile', 'introSections', 'company', 'adDraft']
        : ['profile', 'introSections'],
  });
}
