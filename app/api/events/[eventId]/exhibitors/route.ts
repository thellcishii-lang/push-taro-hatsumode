// app/api/events/[eventId]/exhibitors/route.ts
// 主催者向け: 出店者（会社）の一覧・登録・編集・削除。出店者はイベント
// 所有者だけが管理する。
// 登録すると、そのイベント専用のログインパスワード（アクセスコード）が発行
// され、出店者のメールアドレス宛てに送信される（lib/exhibitor-access.ts）。
// 出店者は Firebase Auth のアカウントを持たない。
// 編集（PATCH）と削除（DELETE）は対象を body の exhibitorId で指定する。
// 削除は履歴（クーポン・店舗課金・広告）がある出店者には 409 で理由を
// 返して断る（lib 側のガード）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import {
  getExhibitor,
  listExhibitors,
  mergeExhibitorCompanyInput,
  normalizeAdvertiserPageStyle,
  normalizeExhibitorImageUrl,
  normalizeIntroSectionsInput,
  parseExhibitorKind,
  updateAdvertiserPageStyle,
  updateExhibitorCompany,
  updateExhibitorIntroSections,
  updateExhibitorLpPage,
  type ExhibitorCompany,
} from '@/lib/event-coupon';
import {
  missingLpSlots,
  normalizeLpPageInput,
  type ExhibitorLpPage,
} from '@/lib/event-lp-page';
import {
  ExhibitorAccessError,
  deleteExhibitorByOrganizer,
  registerExhibitor,
  updateExhibitorByOrganizer,
} from '@/lib/exhibitor-access';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const exhibitors = await listExhibitors(eventId);
  return NextResponse.json({ exhibitors });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const name = typeof body.name === 'string' ? body.name : '';
  if (!name.trim()) {
    return NextResponse.json({ error: '出店者名が必要です' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email : '';
  // お店の写真（任意）。アップロード済み URL か URL 貼り付けを受け付け、
  // https 以外は 400 で理由を返す。
  let imageUrl: string | null;
  try {
    imageUrl = normalizeExhibitorImageUrl(body.imageUrl);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '写真のURLが不正です' },
      { status: 400 },
    );
  }

  try {
    const result = await registerExhibitor({
      eventId,
      name,
      email,
      kind: parseExhibitorKind(body.kind),
      eventName: guard.event.name,
      imageUrl,
    });
    const exhibitors = await listExhibitors(eventId);
    const exhibitor = exhibitors.find((e) => e.id === result.exhibitorId) ?? {
      id: result.exhibitorId,
      kind: parseExhibitorKind(body.kind),
      name: name.trim(),
      description: '',
      chatComment: '',
      chatIconUrl: null,
      imageUrl,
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
    // コード自体はレスポンスに含めない（メールでのみ出店者に渡る）。
    // メール送信の成否は mailSent で返す（失敗しても登録は成立しているので、
    // 画面側は成功表示とは別に警告を出すために使う）。
    return NextResponse.json(
      { exhibitor, mailSent: result.mailSent },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: '出店者の登録に失敗しました' },
      { status: 500 },
    );
  }
}

async function parseJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function bodyExhibitorId(body: Record<string, unknown>): string {
  return typeof body.exhibitorId === 'string' ? body.exhibitorId : '';
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const body = await parseJsonBody(request);
  if (!body) {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const exhibitorId = bodyExhibitorId(body);
  if (!exhibitorId) {
    return NextResponse.json({ error: '出店者が指定されていません' }, { status: 400 });
  }
  const name = typeof body.name === 'string' ? body.name : '';
  const email = typeof body.email === 'string' ? body.email : '';
  // お店の写真は、項目が渡されたときだけ書き換える（null は写真なし）。
  // 渡されなければ lib 側でも触らない。
  let imageUrl: string | null | undefined;
  if (body.imageUrl !== undefined) {
    try {
      imageUrl = normalizeExhibitorImageUrl(body.imageUrl);
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : '写真のURLが不正です',
        },
        { status: 400 },
      );
    }
  }

  // 紹介セクション（画像＋文章。出店者最大2段・広告主最大3段）が来ていれば、
  // 先に検証だけ済ませる（アカウント情報の保存後にまとめて反映する）。
  // 段数の上限は、保存後の種類（body.kind）で判定する。
  const kind = parseExhibitorKind(body.kind);
  let introSections: ReturnType<typeof normalizeIntroSectionsInput> | null =
    null;
  if (body.introSections !== undefined) {
    try {
      introSections = normalizeIntroSectionsInput(body.introSections, kind);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
  }

  // 会社情報（広告主の会社概要・URL・メール・電話番号）が来ていれば、
  // 現在値とマージして検証する（送られた項目だけ差し替える）。
  let company: ExhibitorCompany | null = null;
  if (body.company !== undefined) {
    if (!body.company || typeof body.company !== 'object') {
      return NextResponse.json(
        { error: '会社情報の形式が不正です' },
        { status: 400 },
      );
    }
    const current = await getExhibitor(eventId, exhibitorId);
    if (!current) {
      return NextResponse.json(
        { error: '出店者が見つかりません' },
        { status: 404 },
      );
    }
    const raw = body.company as Record<string, unknown>;
    try {
      company = mergeExhibitorCompanyInput(current.company, raw);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
  }

  // LP風ページのスロットとページの形が来ていれば、先に検証し、
  // 変更後の状態でLP必須スロットのゲートを通す（AI編集APIと同じ判定）。
  let lpPage: ExhibitorLpPage | null = null;
  const touchesLpPage = body.lpPage !== undefined;
  if (touchesLpPage) {
    try {
      lpPage = normalizeLpPageInput(body.lpPage, kind);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
  }
  let pageStyle: ReturnType<typeof normalizeAdvertiserPageStyle> | null =
    null;
  if (body.pageStyle !== undefined) {
    try {
      pageStyle = normalizeAdvertiserPageStyle(body.pageStyle);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
  }
  if (touchesLpPage || pageStyle) {
    const current = await getExhibitor(eventId, exhibitorId);
    if (!current) {
      return NextResponse.json(
        { error: '出店者が見つかりません' },
        { status: 404 },
      );
    }
    const nextPageStyle = pageStyle ?? current.pageStyle;
    if (nextPageStyle === 'lp') {
      const lpMissing = missingLpSlots(
        touchesLpPage ? lpPage : current.lpPage,
        kind,
        company ?? current.company,
      );
      if (lpMissing.length > 0) {
        return NextResponse.json(
          {
            error: `LP風ページにするには必須項目が不足しています: ${lpMissing.join('、')}。不足分を埋めてからLP風にしてください。`,
            lpMissing,
          },
          { status: 400 },
        );
      }
    }
  }

  try {
    const result = await updateExhibitorByOrganizer({
      eventId,
      exhibitorId,
      name,
      email,
      kind,
      imageUrl,
    });
    if (introSections) {
      await updateExhibitorIntroSections(eventId, exhibitorId, introSections);
    }
    if (company) {
      await updateExhibitorCompany(eventId, exhibitorId, company);
    }
    if (touchesLpPage) {
      await updateExhibitorLpPage(eventId, exhibitorId, lpPage);
    }
    if (pageStyle) {
      await updateAdvertiserPageStyle(eventId, exhibitorId, pageStyle);
    }
    const exhibitors = await listExhibitors(eventId);
    const exhibitor = exhibitors.find((e) => e.id === result.exhibitorId) ?? null;
    return NextResponse.json({ exhibitor });
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: '出店者の更新に失敗しました' },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const body = await parseJsonBody(request);
  if (!body) {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
  const exhibitorId = bodyExhibitorId(body);
  if (!exhibitorId) {
    return NextResponse.json({ error: '出店者が指定されていません' }, { status: 400 });
  }

  try {
    await deleteExhibitorByOrganizer({ eventId, exhibitorId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      // 409 は履歴があるための拒否。理由（error）をそのまま画面に返す。
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: '出店者の削除に失敗しました' },
      { status: 500 },
    );
  }
}
