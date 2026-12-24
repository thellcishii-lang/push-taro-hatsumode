// app/ai-connect/[key]/route.ts
// 「一つのURL」接続形（2026-12-24 石井さん決定）:
// キー発行時に出る接続URL（{origin}/ai-connect/{key}）を AI が開くと、
// 説明・実イベントID入りのベースURL・キー・ガイド全文が1つの
// text/plain（Markdown）で返る。主催者・出店者はURLを1つコピーして
// 自分の AI に渡すだけでよい。
//
// セキュリティ:
// - URL自体がキーそのもの。サーバー側で保存済みレコードと照合し
//   （主催者キー → 出店者・広告主キーの順）、有効なキーでなければ
//   理由を分けず 404 だけを返す（存在・失効・期限の区別を漏らさない）。
// - キーは発行直後だけ画面に出る平文で、保存はハッシュのみ
//   （lib/event-ai-edit.ts / lib/exhibitor-ai-key.ts）。
// - noindex / no-store / no-referrer で、検索・キャッシュ・参照元への
//   キーの残留を防ぐ。
import { db } from '@/lib/firebase-admin';
import { resolveAppOrigin } from '@/lib/app-origin';
import { findAiEditKeyEvent } from '@/lib/event-ai-edit';
import { findExhibitorAiKey } from '@/lib/exhibitor-ai-key';
import {
  buildAiConnectDocument,
  buildExhibitorAiConnectDocument,
} from '@/lib/event-ai-edit-guide';

export const dynamic = 'force-dynamic';

const RESPONSE_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
} as const;

function notFound(): Response {
  return new Response('Not found\n', {
    status: 404,
    headers: RESPONSE_HEADERS,
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key: rawKey } = await params;
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  // 発行されるキーは base64url 43文字。明らかに違う形は照合せず 404。
  if (!key || key.length > 200) return notFound();

  try {
    const origin = resolveAppOrigin();
    const organizer = await findAiEditKeyEvent(db, key);
    if (organizer) {
      return new Response(
        buildAiConnectDocument({ origin, eventId: organizer.eventId, key }),
        { headers: RESPONSE_HEADERS },
      );
    }
    const exhibitor = await findExhibitorAiKey(db, key);
    if (exhibitor) {
      return new Response(
        buildExhibitorAiConnectDocument({ origin, key }),
        { headers: RESPONSE_HEADERS },
      );
    }
    return notFound();
  } catch {
    // 内部エラーでも詳細は出さない（キーの有効・無効も漏らさない）。
    return new Response('Error\n', {
      status: 500,
      headers: RESPONSE_HEADERS,
    });
  }
}
