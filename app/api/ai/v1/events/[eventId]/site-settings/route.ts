// app/api/ai/v1/events/[eventId]/site-settings/route.ts
// AI編集: 特設サイト設定の取得・更新。
// 検証・保存は管理画面の API とまったく同じ経路
// （normalizeSiteEnabled / normalizeSiteSettings → updateEvent）を通す。
// AI が送る siteSettings は「一式の置き換え」。部分だけ変えたい場合は、
// 先に GET で現在値を取得し、変える項目以外はそのまま含めて送ること
// （接続ガイドにも明記）。
// 参拝者トップの表示名（bandDisplayName）もこのルートで読み書きする
// （siteEnabled と同じく、PUT で省略したら現在値を維持する）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { normalizeBandDisplayName } from '@/lib/event';
import { updateEvent } from '@/lib/event-store';
import {
  normalizeSiteEnabled,
  normalizeSiteSettings,
  type SiteSettings,
} from '@/lib/event-site';
import {
  recordAiEditLog,
  summarizeSiteSettingsDiff,
} from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

interface SiteSettingsResponse {
  siteEnabled: boolean;
  siteSettings: SiteSettings;
  /** 参拝者トップの表示名（イベント側の設定。未設定は null）。 */
  bandDisplayName: string | null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const response: SiteSettingsResponse = {
    siteEnabled: guard.event.siteEnabled,
    siteSettings: guard.event.siteSettings,
    bandDisplayName: guard.event.bandDisplayName,
  };
  return NextResponse.json(response);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }

  let next: SiteSettingsResponse;
  try {
    next = {
      // siteEnabled は省略されたら現在値を維持する（AI の部分更新で
      // サイトが意図せず無効化されないように）。
      siteEnabled:
        body.siteEnabled === undefined
          ? guard.event.siteEnabled
          : normalizeSiteEnabled(body.siteEnabled),
      siteSettings: normalizeSiteSettings(body.siteSettings),
      // 表示名も省略されたら現在値を維持する（siteEnabled と同じ作法）。
      bandDisplayName:
        body.bandDisplayName === undefined
          ? guard.event.bandDisplayName
          : normalizeBandDisplayName(body.bandDisplayName),
    };
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : '入力内容が不正です。内容を直して再送してください。',
      },
      { status: 400 },
    );
  }

  const before: SiteSettingsResponse = {
    siteEnabled: guard.event.siteEnabled,
    siteSettings: guard.event.siteSettings,
    bandDisplayName: guard.event.bandDisplayName,
  };
  const changes = summarizeSiteSettingsDiff(before, next);
  if (before.bandDisplayName !== next.bandDisplayName) {
    changes.push(
      next.bandDisplayName
        ? `参拝者トップの表示名を「${next.bandDisplayName}」に変更しました`
        : '参拝者トップの表示名をイベント名に戻しました',
    );
  }

  try {
    await updateEvent(eventId, next);
  } catch (error) {
    console.error('[ai/site-settings] 保存に失敗:', error);
    return NextResponse.json(
      { error: '特設サイト設定の保存に失敗しました。時間をおいて再試行してください。' },
      { status: 500 },
    );
  }

  const summary =
    changes.length > 0
      ? changes.join('／')
      : 'サイト設定に変更はありませんでした';
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: 'site-settings',
    summary,
  });
  return NextResponse.json({ ...next, summary });
}
