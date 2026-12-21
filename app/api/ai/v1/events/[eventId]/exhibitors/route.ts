// app/api/ai/v1/events/[eventId]/exhibitors/route.ts
// AI編集: 出店者の取得・登録。
// 登録は管理画面と同じ lib/exhibitor-access.ts の登録処理を通す
// （名前・メールの検証、同一イベント内の重複チェック、パスワード
// 発行、通知メールはそちら側）。管理画面との違いは、発行した
// パスワードの平文もレスポンス（login）で返す点だけ: AI は主催者
// 本人のキーで接続しており、主催者が出店者へログイン情報を正確に
// 伝えるために使う。平文が分かるのは発行したこの一度だけ
// （保存はハッシュのみ）で、接続ガイドにもその旨を明記している。
// 平文は編集履歴（aiEditLogs）には絶対に記録しない。
// 登録はログイン資格の発行を伴うため、ガイドの確認ルール
// （確認カード＋明示的な承認がある場合だけ呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors, parseExhibitorKind } from '@/lib/event-coupon';
import {
  ExhibitorAccessError,
  exhibitorLoginUrl,
  registerExhibitorWithAccessCode,
} from '@/lib/exhibitor-access';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitors = await listExhibitors(eventId);
  return NextResponse.json({ exhibitors });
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
  const name = typeof body.name === 'string' ? body.name : '';
  if (!name.trim()) {
    return NextResponse.json(
      { error: '出店者名（name）が必要です。' },
      { status: 400 },
    );
  }
  const email = typeof body.email === 'string' ? body.email : '';
  const kind = parseExhibitorKind(body.kind);

  try {
    const result = await registerExhibitorWithAccessCode({
      eventId,
      name,
      email,
      kind,
      eventName: guard.event.name,
    });
    const exhibitors = await listExhibitors(eventId);
    const exhibitor = exhibitors.find((e) => e.id === result.exhibitorId) ?? {
      id: result.exhibitorId,
      kind,
      name: name.trim(),
      description: '',
      chatComment: '',
      chatIconUrl: null,
      imageUrl: null,
      introSections: [],
      company: { overview: '', address: null, url: null, email: null, phone: null },
      pageStyle: 'basic' as const,
      lpPage: null,
      email: result.email,
      hasAccessCode: true,
      lang: guard.event.defaultLocale,
      billingSuspended: false,
      couponPaid: false,
    };
    // 履歴の要約にはパスワードを含めない（台帳に平文を残さない）。
    const summary = `出店者を登録しました（「${exhibitor.name}」・${result.email}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'exhibitors',
      summary,
    });
    return NextResponse.json(
      {
        exhibitor,
        // ログイン情報はこの一度だけ平文で分かる。主催者へそのまま
        // 正確に伝えるためのもの（ガイドに明記）。
        login: {
          email: result.email,
          accessCode: result.accessCode,
          loginUrl: exhibitorLoginUrl(eventId, kind),
        },
        mailSent: result.mailSent,
        summary,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: '出店者の登録に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }
}
