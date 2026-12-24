// app/ai-connect/[key]/route.ts
// 「一つのURL」接続形（2026-12-24 石井さん決定）:
// キー発行時に出るAI連携URL（{origin}/ai-connect/{token}）を AI が開くと、
// 説明・実イベントID入りのベースURL・キー・ガイド全文が1つの
// text/plain（Markdown）で返る。主催者・出店者はURLを1つコピーして
// 自分の AI に渡すだけでよい。
//
// 1回限り・24時間期限（2026-12-24 石井さん決定）:
// - URLの中身はキーそのものではなく、キーとは別の1回限りトークン
//   （lib/ai-connect-token.ts。保存はハッシュ＋暗号文のみ）。
// - 最初に開いた1回で消費され、AIはその1回の取得で全部読む。
//   2回目以降・発行から24時間経過後・キー失効後は、何も返らない。
// - HEAD や先読み（prefetch）では消費しない。
//
// セキュリティ:
// - 開けない理由（不存在・消費済み・期限切れ・失効）は区別せず
//   404 だけを返す（存在や状態を漏らさない）。
// - noindex / no-store / no-referrer で、検索・キャッシュ・参照元への
//   トークンの残留を防ぐ。
import { db } from '@/lib/firebase-admin';
import { resolveAppOrigin } from '@/lib/app-origin';
import { consumeAiConnectToken } from '@/lib/ai-connect-token';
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

/** 先読み（prefetch/prerender）かどうか。消費してはいけない取得。 */
function isPrefetch(request: Request): boolean {
  const purpose = (
    request.headers.get('sec-purpose') ??
    request.headers.get('purpose') ??
    ''
  ).toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('prerender');
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key: rawToken } = await params;
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  // 発行されるトークンは base64url 43文字。明らかに違う形は照合せず 404。
  if (!token || token.length > 200) return notFound();
  // 先読みで消費しない（本番の取得が来た時に開けるよう残す）。
  if (isPrefetch(request)) return notFound();

  try {
    const consumed = await consumeAiConnectToken(db, token);
    if (!consumed) return notFound();
    const origin = resolveAppOrigin();
    const body =
      consumed.kind === 'organizer'
        ? buildAiConnectDocument({
            origin,
            eventId: consumed.eventId,
            key: consumed.key,
          })
        : buildExhibitorAiConnectDocument({ origin, key: consumed.key });
    return new Response(body, { headers: RESPONSE_HEADERS });
  } catch {
    // 内部エラーでも詳細は出さない（トークンの有効・無効も漏らさない）。
    return new Response('Error\n', {
      status: 500,
      headers: RESPONSE_HEADERS,
    });
  }
}

/** HEAD では消費しない（存在確認にも使わせないため一律 404）。 */
export async function HEAD() {
  return notFound();
}
