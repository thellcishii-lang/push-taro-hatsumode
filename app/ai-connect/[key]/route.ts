// app/ai-connect/[key]/route.ts
// 「一つのURL」接続形（2026-12-24 石井さん決定）:
// キー発行時に出るAI連携URL（{origin}/ai-connect/{token}）を AI が
// 開くと、元の接続メッセージそのものだけが返る（ガイドURL、
// 実イベントID入りのベースURL、実キー入りの X-AI-Key 行、
// setup-status とガイド付きセットアップの進め方、明示IDの行）。
// 見出し・説明・ガイド全文など、接続メッセージ以外のものは
// 一切足さない（書き方で伝わり方が壊れたため）。主催者・出店者は
// URLを1つコピーして自分の AI に渡すだけでよい。HTML を受け付ける
// 取得系（ブラウザやHTML抽出型のAI）には、同じ本文を <pre> に
// 入れた最小のHTMLでも返す（見える文はプレーンテキストと同一）。
//
// 1回限り・24時間期限（2026-12-24 石井さん決定）:
// - URLの中身はキーそのものではなく、キーとは別の1回限りトークン
//   （lib/ai-connect-token.ts。保存はハッシュ＋暗号文のみ）。
// - 最初に開いた1回で消費され、AIはその1回の取得で全部読む。
//   2回目以降・発行から24時間経過後・キー失効後は、何も返らない。
// - HEAD・先読み（prefetch）・貼り先のリンクプレビュー取得では
//   消費しない（プレビューで1回限りが潰れるのを防ぐ）。
//
// セキュリティ:
// - 開けない理由（不存在・消費済み・期限切れ・失効）は区別せず
//   404 だけを返す（存在や状態を漏らさない）。404・500 は
//   Accept によらず同じ形にする。
// - noindex / no-store / no-referrer で、検索・キャッシュ・参照元への
//   トークンの残留を防ぐ。
import { db } from '@/lib/firebase-admin';
import { resolveAppOrigin } from '@/lib/app-origin';
import { consumeAiConnectToken } from '@/lib/ai-connect-token';
import {
  buildAiConnectionMessage,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';

export const dynamic = 'force-dynamic';

const COMMON_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
} as const;

const PLAIN_HEADERS = {
  ...COMMON_HEADERS,
  'Content-Type': 'text/plain; charset=utf-8',
} as const;

const HTML_HEADERS = {
  ...COMMON_HEADERS,
  'Content-Type': 'text/html; charset=utf-8',
} as const;

function notFound(): Response {
  return new Response('Not found\n', {
    status: 404,
    headers: PLAIN_HEADERS,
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

/**
 * 貼り先（チャット・SNS）がリンクプレビューを作るための取得かどうか。
 * これで消費されると、本来のAIが開く前に1回限りが潰れてしまうため、
 * 消費せず一律404を返す。AIの取得系一般を止めないよう、既知の
 * プレビュー用UAだけに限る。
 */
const LINK_PREVIEW_UA_MARKERS = [
  'slackbot',
  'twitterbot',
  'facebookexternalhit',
  'discordbot',
  'telegrambot',
  'whatsapp',
  'line-poker',
  'linkedinbot',
  'pinterest',
  'redditbot',
  'skypeuripreview',
  'vkshare',
  'embedly',
] as const;

function isLinkPreview(request: Request): boolean {
  const ua = (request.headers.get('user-agent') ?? '').toLowerCase();
  return LINK_PREVIEW_UA_MARKERS.some((marker) => ua.includes(marker));
}

/** HTML を受け付ける取得系かどうか（ブラウザ・HTML抽出型のAI）。 */
function wantsHtml(request: Request): boolean {
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  return accept.includes('text/html');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** 同じ本文を <pre> に入れた最小のHTML（HTML抽出型の取得系向け）。 */
function toHtmlDocument(body: string): string {
  return [
    '<!doctype html>',
    '<html lang="ja">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="robots" content="noindex, nofollow">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '</head>',
    '<body>',
    `<pre>${escapeHtml(body)}</pre>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key: rawToken } = await params;
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  // 発行されるトークンは base64url 43文字。明らかに違う形は照合せず 404。
  if (!token || token.length > 200) return notFound();
  // 先読み・リンクプレビューで消費しない（本番の取得が来た時に
  // 開けるよう残す）。
  if (isPrefetch(request) || isLinkPreview(request)) return notFound();

  try {
    const consumed = await consumeAiConnectToken(db, token);
    if (!consumed) return notFound();
    const origin = resolveAppOrigin();
    // 本文は元の接続メッセージそのものだけ（実キー差し込み済み）。
    const body =
      consumed.kind === 'organizer'
        ? buildAiConnectionMessage({
            origin,
            eventId: consumed.eventId,
            key: consumed.key,
          })
        : buildExhibitorAiConnectionMessage({
            origin,
            kind: consumed.exhibitorKind ?? 'shop',
            key: consumed.key,
            eventId: consumed.eventId,
            exhibitorId: consumed.exhibitorId,
          });
    if (wantsHtml(request)) {
      return new Response(toHtmlDocument(body), { headers: HTML_HEADERS });
    }
    return new Response(body, { headers: PLAIN_HEADERS });
  } catch {
    // 内部エラーでも詳細は出さない（トークンの有効・無効も漏らさない）。
    return new Response('Error\n', {
      status: 500,
      headers: PLAIN_HEADERS,
    });
  }
}

/** HEAD では消費しない（存在確認にも使わせないため一律 404）。 */
export async function HEAD() {
  return notFound();
}
