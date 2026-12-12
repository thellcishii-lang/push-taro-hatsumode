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
      // 広告主ページの形（ベーシック／LP風）。広告主のみ。
      ...(exhibitor.kind === 'advertiser'
        ? { pageStyle: exhibitor.pageStyle }
        : {}),
    },
    // このキーでできること（自分のレコードだけ）。
    // 自分のクーポンの作成・編集・削除もこのキーで扱う
    // （投稿方式の判定は出店者画面と同じ lib の判定を通す）。
    scope:
      exhibitor.kind === 'advertiser'
        ? ['profile', 'introSections', 'company', 'pageStyle', 'adDraft', 'coupons']
        : ['profile', 'introSections', 'coupons'],
  });
}
