// app/api/events/[eventId]/exhibitors/photo/route.ts
// お店の写真のアップロード。呼び出せるのは2者:
// - 主催者（イベント所有者）: 管理画面の出店者フォームから。
// - 出店者本人: 消込画面のお店ページ編集から。
// どちらか一方の認証が通れば、Admin SDK で Storage に保存し、
// 表示用 URL を返す。返した URL を出店者の imageUrl に入れて保存する。
// 保存先: events/{eventId}/exhibitor-photos/{uuid}.{ext}
// 検証（jpg/png/webp、1枚5MBまで）は lib/event-coupon.ts の
// validateExhibitorPhoto（クーポン画像と同じ規則）。
// 書き込みは Admin SDK 経由のみで、storage.rules 側は読み取りだけを
// 公開する（クーポン画像と同じ形）。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { getRequestAuth, requireEventOwner } from '@/lib/event-auth';
import {
  exhibitorPhotoStoragePath,
  getExhibitor,
  validateExhibitorPhoto,
} from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

/**
 * 主催者（所有者）か出店者本人なら true。
 * どちらでもない場合は、主催者ガードのエラー（401/403/404）をそのまま返す。
 */
async function authorize(
  request: Request,
  eventId: string,
): Promise<{ error: NextResponse } | { ok: true }> {
  const guard = await requireEventOwner(request, eventId);
  if (!('error' in guard)) return { ok: true };

  // 出店者本人としての認証も試す（このイベントの出店者であることまで確認）。
  const auth = await getRequestAuth(request);
  if (auth?.exhibitor && auth.exhibitor.eventId === eventId) {
    const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
    if (exhibitor) return { ok: true };
  }
  return { error: guard.error };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const authz = await authorize(request, eventId);
  if ('error' in authz) return authz.error;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file が必要です' }, { status: 400 });
  }

  const validation = validateExhibitorPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = exhibitorPhotoStoragePath(
    eventId,
    `${randomUUID()}.${validation.extension}`,
  );
  try {
    const bucket = getStorage().bucket();
    const storedFile = bucket.file(storagePath);
    const buffer = Buffer.from(await file.arrayBuffer());
    await storedFile.save(buffer, {
      metadata: { contentType: file.type },
    });
    await storedFile.makePublic();
    const url = `https://storage.googleapis.com/${bucket.name}/${storagePath}`;
    return NextResponse.json({ url, storagePath });
  } catch (error) {
    console.error('[exhibitors/photo] Storage 保存に失敗:', error);
    return NextResponse.json(
      { error: '画像のアップロードに失敗しました' },
      { status: 500 },
    );
  }
}
