// app/api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]/route.ts
// AI編集: 出店者1件の取得・変更・削除。
// 変更は管理画面の出店者編集（名前・メールアドレス・種類:
// lib/exhibitor-access.ts の updateExhibitorByOrganizer）と、出店者
// ページのプロフィール（紹介文・写真URL・紹介セクション・チャットの
// ひとこと: lib/event-coupon.ts）を、送った項目だけ差し替える形で扱う。
// 削除は管理画面と同じ deleteExhibitorByOrganizer を通し、
// クーポン・店舗課金・広告の履歴がある出店者は 409 で理由を返して
// 断る（履歴保護は lib 側のガード）。
// 削除は取り消せないため、ガイドの確認ルール（確認カード＋明示的な
// 承認がある場合だけ呼ぶ）を守る前提で用意する。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import {
  getExhibitor,
  normalizeExhibitorChatComment,
  mergeExhibitorCompanyInput,
  normalizeExhibitorProfileInput,
  normalizeIntroSectionsInput,
  parseExhibitorKind,
  updateExhibitorChatComment,
  updateExhibitorCompany,
  updateExhibitorIntroSections,
  updateExhibitorProfile,
} from '@/lib/event-coupon';
import {
  ExhibitorAccessError,
  deleteExhibitorByOrganizer,
  updateExhibitorByOrganizer,
} from '@/lib/exhibitor-access';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

const NOT_FOUND_ERROR =
  'その出店者は見つかりません。先に出店者一覧を取得して、idを確認してください。';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return NextResponse.json({ error: NOT_FOUND_ERROR }, { status: 404 });
  }
  return NextResponse.json({ exhibitor });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = await getExhibitor(eventId, exhibitorId);
  if (!current) {
    return NextResponse.json({ error: NOT_FOUND_ERROR }, { status: 404 });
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

  const touchesAccount =
    body.name !== undefined || body.email !== undefined || body.kind !== undefined;
  const touchesProfile =
    body.description !== undefined || body.imageUrl !== undefined;
  const touchesIntroSections = body.introSections !== undefined;
  const touchesChatComment = body.chatComment !== undefined;
  const touchesCompany = body.company !== undefined;
  if (
    !touchesAccount &&
    !touchesProfile &&
    !touchesIntroSections &&
    !touchesChatComment &&
    !touchesCompany
  ) {
    return NextResponse.json(
      {
        error:
          '変更する項目がありません。name・email・kind・description・imageUrl・introSections・chatComment・company のいずれかを送ってください。',
      },
      { status: 400 },
    );
  }

  try {
    const changed: string[] = [];
    if (touchesAccount) {
      // 管理画面の編集と同じ検証・重複チェックを通す。送られなかった
      // 項目は現在値で埋める（lib 側は3項目そろった形で受ける）。
      await updateExhibitorByOrganizer({
        eventId,
        exhibitorId,
        name: typeof body.name === 'string' ? body.name : current.name,
        email: typeof body.email === 'string' ? body.email : (current.email ?? ''),
        kind:
          body.kind !== undefined
            ? parseExhibitorKind(body.kind)
            : current.kind,
      });
      changed.push('名前・メールアドレス・種類');
    }
    if (touchesProfile) {
      const profile = normalizeExhibitorProfileInput({
        description:
          body.description !== undefined ? body.description : current.description,
        imageUrl:
          body.imageUrl !== undefined
            ? body.imageUrl
            : (current.imageUrl ?? undefined),
      });
      await updateExhibitorProfile(eventId, exhibitorId, profile);
      changed.push('プロフィール');
    }
    if (touchesIntroSections) {
      // 段数の上限は変更後の種類で判定する（種類も同時に変わる場合）。
      const resultKind =
        body.kind !== undefined
          ? parseExhibitorKind(body.kind)
          : current.kind;
      const introSections = normalizeIntroSectionsInput(
        body.introSections,
        resultKind,
      );
      await updateExhibitorIntroSections(eventId, exhibitorId, introSections);
      changed.push('紹介セクション');
    }
    if (touchesCompany) {
      if (!body.company || typeof body.company !== 'object') {
        return NextResponse.json(
          { error: 'company の形式が不正です' },
          { status: 400 },
        );
      }
      const raw = body.company as Record<string, unknown>;
      const company = mergeExhibitorCompanyInput(current.company, raw);
      await updateExhibitorCompany(eventId, exhibitorId, company);
      changed.push('会社情報');
    }
    if (touchesChatComment) {
      const chatComment = normalizeExhibitorChatComment(body.chatComment);
      await updateExhibitorChatComment(eventId, exhibitorId, chatComment);
      changed.push('ひとこと');
    }

    const exhibitor = (await getExhibitor(eventId, exhibitorId)) ?? current;
    const summary = `出店者を変更しました（「${exhibitor.name}」・${changed.join('・')}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `exhibitors/${exhibitorId}`,
      summary,
    });
    return NextResponse.json({ exhibitor, summary });
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '出店者の変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const current = await getExhibitor(eventId, exhibitorId);
  if (!current) {
    return NextResponse.json({ error: NOT_FOUND_ERROR }, { status: 404 });
  }

  try {
    await deleteExhibitorByOrganizer({ eventId, exhibitorId });
  } catch (error) {
    if (error instanceof ExhibitorAccessError) {
      // 409 は履歴があるための拒否。理由をそのまま AI に返す
      // （主催者への報告と代替案の検討に使う）。
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: '出店者の削除に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary = `出店者を削除しました（「${current.name}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'delete',
    target: `exhibitors/${exhibitorId}`,
    summary,
  });
  return NextResponse.json({ deleted: true, exhibitor: current, summary });
}
