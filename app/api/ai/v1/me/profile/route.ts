// app/api/ai/v1/me/profile/route.ts
// 出店者・広告主の自分専用キー: 自分のプロフィールの取得・変更。
// 対象は自分のレコードだけ（キーから特定した本人）。変更できるのは
// 紹介文・写真URL・ひとこと・紹介セクション（出店者最大2段・広告主
// 最大3段）と、広告主の会社情報（会社概要・URL・メール・電話番号）。
// 名前・メールアドレス（ログインID）・種類は主催者が管理するため
// ここでは変えられない。クーポンは /api/ai/v1/me/coupons 側で扱う。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import {
  getExhibitor,
  normalizeAdvertiserPageStyle,
  normalizeExhibitorChatComment,
  mergeExhibitorCompanyInput,
  normalizeExhibitorProfileInput,
  normalizeIntroSectionsInput,
  updateAdvertiserPageStyle,
  updateExhibitorChatComment,
  updateExhibitorCompany,
  updateExhibitorIntroSections,
  updateExhibitorProfile,
  type EventExhibitor,
} from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

/** AI に返す自分のプロフィール（ログイン用メールアドレス等は出さない）。 */
function publicProfile(exhibitor: EventExhibitor) {
  return {
    id: exhibitor.id,
    kind: exhibitor.kind,
    name: exhibitor.name,
    description: exhibitor.description,
    imageUrl: exhibitor.imageUrl,
    chatComment: exhibitor.chatComment,
    introSections: exhibitor.introSections,
    company: exhibitor.company,
    // 広告主ページの形（ベーシック／LP風）。広告主のみ。
    ...(exhibitor.kind === 'advertiser'
      ? { pageStyle: exhibitor.pageStyle }
      : {}),
  };
}

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  return NextResponse.json({ profile: publicProfile(guard.exhibitor) });
}

export async function PATCH(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { eventId, exhibitor } = guard;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  const touchesProfile =
    body.description !== undefined || body.imageUrl !== undefined;
  const touchesIntroSections = body.introSections !== undefined;
  const touchesChatComment = body.chatComment !== undefined;
  const touchesCompany = body.company !== undefined;
  const touchesPageStyle = body.pageStyle !== undefined;
  if (
    !touchesProfile &&
    !touchesIntroSections &&
    !touchesChatComment &&
    !touchesCompany &&
    !touchesPageStyle
  ) {
    return NextResponse.json(
      {
        error:
          '変更する項目がありません。description・imageUrl・introSections・chatComment・company・pageStyle のいずれかを送ってください。',
      },
      { status: 400 },
    );
  }
  if (touchesPageStyle && exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      {
        error:
          'ページの形（pageStyle）は広告主だけが持つ項目です。出店者は description・imageUrl・introSections・chatComment を使ってください。',
      },
      { status: 400 },
    );
  }
  if (touchesCompany && exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      {
        error:
          '会社情報（company）は広告主だけが持つ項目です。出店者は description・imageUrl・introSections・chatComment を使ってください。',
      },
      { status: 400 },
    );
  }

  try {
    const changed: string[] = [];
    if (touchesProfile) {
      const profile = normalizeExhibitorProfileInput({
        description:
          body.description !== undefined
            ? body.description
            : exhibitor.description,
        imageUrl:
          body.imageUrl !== undefined
            ? body.imageUrl
            : (exhibitor.imageUrl ?? undefined),
      });
      await updateExhibitorProfile(eventId, exhibitor.id, profile);
      changed.push('プロフィール');
    }
    if (touchesIntroSections) {
      const introSections = normalizeIntroSectionsInput(
        body.introSections,
        exhibitor.kind,
      );
      await updateExhibitorIntroSections(eventId, exhibitor.id, introSections);
      changed.push('紹介セクション');
    }
    if (touchesChatComment) {
      const chatComment = normalizeExhibitorChatComment(body.chatComment);
      await updateExhibitorChatComment(eventId, exhibitor.id, chatComment);
      changed.push('ひとこと');
    }
    if (touchesCompany) {
      if (!body.company || typeof body.company !== 'object') {
        return NextResponse.json(
          { error: 'company の形式が不正です' },
          { status: 400 },
        );
      }
      const raw = body.company as Record<string, unknown>;
      const company = mergeExhibitorCompanyInput(exhibitor.company, raw);
      await updateExhibitorCompany(eventId, exhibitor.id, company);
      changed.push('会社情報');
    }

    if (touchesPageStyle) {
      const pageStyle = normalizeAdvertiserPageStyle(body.pageStyle);
      await updateAdvertiserPageStyle(eventId, exhibitor.id, pageStyle);
      changed.push('ページの形');
    }

    const updated = (await getExhibitor(eventId, exhibitor.id)) ?? exhibitor;
    const summary = `自分のプロフィールを変更しました（「${updated.name}」・${changed.join('・')}）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'update',
      target: `exhibitors/${exhibitor.id}`,
      summary,
    });
    return NextResponse.json({ profile: publicProfile(updated), summary });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'プロフィールの変更に失敗しました。時間をおいて再試行してください。',
      },
      { status: 400 },
    );
  }
}
