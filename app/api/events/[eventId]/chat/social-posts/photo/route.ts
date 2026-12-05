// app/api/events/[eventId]/chat/social-posts/photo/route.ts
// SNS投稿の写真アップロード（登録済み参拝者 or 出店者）。
// Admin SDK で Storage に保存し、表示用 URL を返す。
// 保存先: events/{eventId}/social-photos/{uuid}.{ext}
// 検証（jpg/png/webp、1枚5MBまで）は lib/event-social.ts の
// validateSocialPhoto。書き込みは Admin SDK 経由のみで、
// storage.rules 側は読み取りだけを公開する（PR #48 の主催者向け
// アップロードと同じ保存先・同じ形）。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { requireChatPoster } from '@/lib/chat-poster-auth';
import { socialPhotoStoragePath, validateSocialPhoto } from '@/lib/event-social';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const auth = await requireChatPoster(request, eventId);
  if ('error' in auth) return auth.error;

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

  const validation = validateSocialPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = socialPhotoStoragePath(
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
    console.error('[chat/social-posts/photo] Storage 保存に失敗:', error);
    return NextResponse.json(
      { error: '写真のアップロードに失敗しました' },
      { status: 500 },
    );
  }
}
