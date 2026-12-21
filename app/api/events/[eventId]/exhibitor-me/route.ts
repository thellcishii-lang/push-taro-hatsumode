// app/api/events/[eventId]/exhibitor-me/route.ts
// 出店者画面用: 出店者セッション（カスタムトークン）の所属出店者を返す。
// PATCH は出店者本人の表示言語の変更と、出店者ページのプロフィール
// （紹介文・写真URL・紹介セクション・ページの形・LP風ページの
// スロット）、チャット用ひとこと・チャット用アイコンの保存。
// pageStyle を 'lp' にするときはLP必須スロットのゲートを通す
// （AI編集APIと同じ判定）。
// どれかだけの更新もできる。
// 認可はトークンのクレーム（eventId / exhibitorId）が正本で、ドキュメントの
// 存在も確認する。旧方式の Auth アカウント（authUid）照合は廃止した。
import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/event-auth';
import { getEvent } from '@/lib/event-store';
import {
  getExhibitor,
  normalizeExhibitorChatComment,
  normalizeExhibitorChatIconUrl,
  normalizeExhibitorProfileInput,
  normalizeAdvertiserPageStyle,
  normalizeIntroSectionsInput,
  updateAdvertiserPageStyle,
  updateExhibitorChatComment,
  updateExhibitorChatIconUrl,
  updateExhibitorIntroSections,
  updateExhibitorLanguage,
  updateExhibitorLpPage,
  updateExhibitorProfile,
} from '@/lib/event-coupon';
import {
  missingLpSlots,
  normalizeLpPageInput,
  type ExhibitorLpPage,
} from '@/lib/event-lp-page';
import type { ExhibitorIntroSection } from '@/lib/event-coupon';
import type { EventExhibitor } from '@/lib/event-coupon';
import { isLocale } from '@/lib/i18n';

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
  // 特設サイトが有効かどうか（消込画面の特設サイト入口の表示制御に使う）
  const event = await getEvent(eventId);
  return NextResponse.json({
    exhibitor: session.exhibitor,
    siteEnabled: event?.siteEnabled ?? false,
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await sessionExhibitor(request, eventId);
  if ('error' in session) return session.error;
  const { exhibitor } = session;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }

  let updated: EventExhibitor = exhibitor;

  // 表示言語の変更（lang が来たときだけ）
  if (body.lang !== undefined) {
    if (!isLocale(body.lang)) {
      return NextResponse.json({ error: '対応していない言語です' }, { status: 400 });
    }
    await updateExhibitorLanguage(eventId, exhibitor.id, body.lang);
    updated = { ...updated, lang: body.lang };
  }

  // チャットのトーク一覧に出す「ひとこと」の保存
  if (body.chatComment !== undefined) {
    let chatComment: string;
    try {
      chatComment = normalizeExhibitorChatComment(body.chatComment);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorChatComment(eventId, exhibitor.id, chatComment);
    updated = { ...updated, chatComment };
  }

  // チャットのアイコン画像 URL の保存（ひとことと同じ作法）
  if (body.chatIconUrl !== undefined) {
    let chatIconUrl: string | null;
    try {
      chatIconUrl = normalizeExhibitorChatIconUrl(body.chatIconUrl);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorChatIconUrl(eventId, exhibitor.id, chatIconUrl);
    updated = { ...updated, chatIconUrl };
  }

  // 出店者ページのプロフィール（紹介文・写真URL）の保存
  if (body.description !== undefined || body.imageUrl !== undefined) {
    let profile: { description: string; imageUrl: string | null };
    try {
      profile = normalizeExhibitorProfileInput({
        description: body.description ?? updated.description,
        imageUrl: body.imageUrl ?? updated.imageUrl ?? undefined,
      });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorProfile(eventId, exhibitor.id, profile);
    updated = { ...updated, ...profile };
  }

  // お店ページの紹介セクション（画像＋文章。出店者最大2段・広告主最大3段）の保存
  if (body.introSections !== undefined) {
    let introSections: ExhibitorIntroSection[];
    try {
      introSections = normalizeIntroSectionsInput(
        body.introSections,
        exhibitor.kind,
      );
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    await updateExhibitorIntroSections(eventId, exhibitor.id, introSections);
    updated = { ...updated, introSections };
  }

  // ページの形（ベーシック／LP風）とLP風ページのスロット。
  // 本人の選択で、連携したAIが読んで作り分ける。出店者・広告主とも
  // 選べる。'lp' にするときは必須スロットがそろっていないと断る
  // （同じリクエストの lpPage は変更後の状態として判定に数える）。
  if (body.lpPage !== undefined || body.pageStyle !== undefined) {
    let lpPage: ExhibitorLpPage | null = null;
    let pageStyle;
    try {
      if (body.lpPage !== undefined) {
        lpPage = normalizeLpPageInput(body.lpPage, exhibitor.kind);
      }
      if (body.pageStyle !== undefined) {
        pageStyle = normalizeAdvertiserPageStyle(body.pageStyle);
      }
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '入力が不正です' },
        { status: 400 },
      );
    }
    const nextPageStyle = pageStyle ?? updated.pageStyle;
    if (nextPageStyle === 'lp') {
      const lpMissing = missingLpSlots(
        body.lpPage !== undefined ? lpPage : updated.lpPage,
        exhibitor.kind,
        updated.company,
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
    if (body.lpPage !== undefined) {
      await updateExhibitorLpPage(eventId, exhibitor.id, lpPage);
      updated = { ...updated, lpPage };
    }
    if (pageStyle !== undefined) {
      await updateAdvertiserPageStyle(eventId, exhibitor.id, pageStyle);
      updated = { ...updated, pageStyle };
    }
  }

  return NextResponse.json({ exhibitor: updated });
}
