// app/api/events/[eventId]/app-icon/route.ts
// ホーム画面アイコン画像のアップロード。呼び出せるのは主催者
// （イベント所有者）だけ: 管理画面の設定（参拝者画面設定）から。
// Admin SDK で Storage に保存し、表示用 URL を返す。返した URL を
// イベントの appIconUrl に入れて保存する（保存はイベント更新 API）。
// 保存先: events/{eventId}/app-icons/{uuid}.{ext}
// 検証（jpg/png/webp、1枚5MBまで）は lib/event-coupon.ts の
// validateAppIconPhoto（クーポン画像と同じ規則）。
// 書き込みは Admin SDK 経由のみで、storage.rules 側は読み取りだけを
// 公開する（クーポン画像・お店の写真と同じ形）。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { requireEventOwner } from '@/lib/event-auth';
import {
  appIconPhotoStoragePath,
  validateAppIconPhoto,
} from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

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

  const validation = validateAppIconPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = appIconPhotoStoragePath(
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
    console.error('[app-icon] Storage 保存に失敗:', error);
    return NextResponse.json(
      { error: '画像のアップロードに失敗しました' },
      { status: 500 },
    );
  }
}
