// app/api/ai/v1/events/[eventId]/images/route.ts
// AI編集キー: 画像ファイルそのもののアップロード。
// これまでは AI が https の URL を用意しないと画像を設定できなかった
// ため、主催者が AI に画像を渡して「これをヒーロー画像にしたい」と
// 頼んでも差し替えられなかった。ここで画像を受け取り、Admin SDK で
// Storage に保存し、表示用 URL を返す。返した URL を、クーポンの
// imageUrl・説明ページの topImageUrl / blocks の imageUrl・出店者の
// imageUrl など、既存の各項目にそのまま設定する。
// 保存先: events/{eventId}/ai-uploads/{uuid}.{ext}
// 検証（jpg/png/webp、1枚5MBまで）は lib/event-coupon.ts の
// validateAiUploadPhoto（クーポン画像と同じ規則）。
// 書き込みは Admin SDK 経由のみで、storage.rules 側は読み取りだけを
// 公開する（クーポン画像と同じ形）。
// 形式は multipart/form-data（フィールド名 file）: アプリ内の既存の
// アップロード API（クーポン画像・お店の写真・ホーム画面アイコン）と
// 同じ形にそろえた。JSON の base64 は容量が約3割増えるうえ、
// ツール呼び出し側でも扱いが煩雑になるため採用していない。
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { aiUploadStoragePath, validateAiUploadPhoto } from '@/lib/event-coupon';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        error:
          'リクエスト形式が不正です。multipart/form-data で、file フィールドに画像を入れて送ってください。',
      },
      { status: 400 },
    );
  }
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      {
        error:
          '画像ファイルが必要です。multipart/form-data の file フィールドで送ってください。',
      },
      { status: 400 },
    );
  }

  const validation = validateAiUploadPhoto({
    contentType: file.type,
    size: file.size,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storagePath = aiUploadStoragePath(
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
    const summary = `画像をアップロードしました。この URL を、設定したい項目（クーポンの imageUrl・説明ページの topImageUrl や blocks の imageUrl・出店者の imageUrl など）にそのまま設定してください。`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'upload',
      target: `images/${storagePath}`,
      summary: `画像をアップロードしました（${storagePath}）`,
    });
    return NextResponse.json({ url, storagePath, summary });
  } catch (error) {
    console.error('[ai/images] Storage 保存に失敗:', error);
    return NextResponse.json(
      {
        error:
          '画像のアップロードに失敗しました。時間をおいて再試行してください。',
      },
      { status: 500 },
    );
  }
}
