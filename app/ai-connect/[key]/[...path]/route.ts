// app/ai-connect/[key]/[...path]/route.ts
// AI連携URLを API ベースURLとして使う中継（DX-taro と同じ入口）。
// /ai-connect/{token}/setup-status のように続きにパスを付けて叩くと、
// サーバー側でトークンを照合・キー復号し、内部API
// （/api/ai/v1/events/{eventId}/...、出店者・広告主は /api/ai/v1/me/...、
// SNS AI連携は /api/events/{eventId}/social-queue...）
// へ X-AI-Key（SNS AI連携は X-Queue-Key）付きで中継する。
// AI 側に認証ヘッダーは不要
// （URL自体が鍵）。ヘッダーを付けられない取得系（Dola 等）でも
// setup-status がそのまま200になる形（2026-12-24 石井さん指定）。
//
// - 本文表示猶予（最初に開いてから30分）を過ぎても、この中継は
//   キーが失効するまで使える。
// - 無効・未開封のまま24時間経過・失効済みは理由を区別しない404。
// - HEAD・プリフェッチでは404にしない（開いた時刻も記録しない）。
// - 中継先は内部APIの既知の形だけに組み立て、パス遡行は受け付けない。
import { db } from '@/lib/firebase-admin';
import {
  isLegacyAiConnectToken,
  openAiConnectToken,
  parseAiConnectToken,
} from '@/lib/ai-connect-token';
import { resolveInternalOrigin } from '@/lib/app-origin';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
} as const;

const NOT_FOUND_BODY = [
  'この連携URLは使えません。',
  '発行から24時間が過ぎたか、キーが失効している可能性があります。',
  '発行した人に、新しい連携URLを発行して、渡し直してもらってください。',
  '',
].join('\n');

function plain(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function readToken(raw: string): string {
  try {
    return decodeURIComponent(raw ?? '').trim();
  } catch {
    return '';
  }
}

function isPrefetch(request: Request): boolean {
  const purpose = [
    request.headers.get('sec-purpose') ?? '',
    request.headers.get('purpose') ?? '',
    request.headers.get('x-purpose') ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('prerender');
}

/**
 * 続きのパスから内部APIのパスを組み立てる（純粋関数）。
 * 主催者: /setup-status → /api/ai/v1/events/{eventId}/setup-status
 *         /summary → /api/ai/v1/events/{eventId}（現状まとめ）
 * 出店者・広告主: /me → /api/ai/v1/me、/me/profile → /api/ai/v1/me/profile、
 *         /profile → /api/ai/v1/me/profile。
 *         主催者向けの最初の一手（/setup-status・/summary）を出店者・
 *         広告主のAIが叩いても404にせず、所属情報（/api/ai/v1/me）を
 *         返す（ガイドの主催者章を先に読んだAIでも接続確認が通る形）。
 * SNS AI連携: /queue・/setup-status・/summary → キュー確認
 *         （/api/events/{eventId}/social-queue）、
 *         /queue/{postId}/posted → 完了報告。
 * 遡行・空・不正なセグメントは null。
 */
export function aiConnectInternalPath(input: {
  kind: 'organizer' | 'exhibitor' | 'social';
  eventId: string;
  path: string[];
}): string | null {
  const segments: string[] = [];
  for (const raw of input.path) {
    let segment = '';
    try {
      segment = decodeURIComponent(raw ?? '');
    } catch {
      return null;
    }
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('/') ||
      segment.includes('\\') ||
      segment.includes('\0')
    ) {
      return null;
    }
    segments.push(segment);
  }
  if (segments.length === 0) return null;
  const encoded = segments.map((segment) => encodeURIComponent(segment));
  if (input.kind === 'social') {
    // SNS投稿キュー: /queue・/setup-status・/summary はキュー確認、
    // /queue/{postId}/posted は完了報告へ中継する。
    const base = `/api/events/${encodeURIComponent(input.eventId)}/social-queue`;
    if (
      segments.length === 1 &&
      (segments[0] === 'queue' ||
        segments[0] === 'setup-status' ||
        segments[0] === 'summary')
    ) {
      return base;
    }
    if (
      segments.length === 3 &&
      segments[0] === 'queue' &&
      segments[2] === 'posted'
    ) {
      return `${base}/${encoded[1]}/posted`;
    }
    return null;
  }
  if (input.kind === 'organizer') {
    const base = `/api/ai/v1/events/${encodeURIComponent(input.eventId)}`;
    if (segments.length === 1 && segments[0] === 'summary') return base;
    return `${base}/${encoded.join('/')}`;
  }
  const rest = segments[0] === 'me' ? encoded.slice(1) : encoded;
  if (
    rest.length === 0 ||
    (rest.length === 1 &&
      (rest[0] === 'setup-status' || rest[0] === 'summary'))
  ) {
    return '/api/ai/v1/me';
  }
  return `/api/ai/v1/me/${rest.join('/')}`;
}

async function handle(
  request: Request,
  params: Promise<{ key: string; path: string[] }>,
): Promise<Response> {
  const { key: rawToken, path } = await params;
  const token = readToken(rawToken);
  if (!parseAiConnectToken(token) && !isLegacyAiConnectToken(token)) {
    return plain(NOT_FOUND_BODY, 404);
  }
  if (request.method === 'HEAD' || isPrefetch(request)) {
    return new Response(null, { status: 200, headers: HEADERS });
  }

  // 中継先は内部 origin。request.url の origin（https://0.0.0.0:8080）を
  // そのまま使うと平文 HTTP の自プロセスへ TLS 接続して失敗する。
  const origin = resolveInternalOrigin(request);

  try {
    const opened = await openAiConnectToken(db, token);
    if (!opened) {
      return plain(NOT_FOUND_BODY, 404);
    }
    const internalPath = aiConnectInternalPath({
      kind: opened.kind,
      eventId: opened.eventId,
      path: path ?? [],
    });
    if (!internalPath) {
      return plain(NOT_FOUND_BODY, 404);
    }
    const query = new URL(request.url).search;
    const headers = new Headers();
    if (opened.kind === 'social') {
      headers.set('x-queue-key', opened.key);
    } else {
      headers.set('x-ai-key', opened.key);
    }
    const contentType = request.headers.get('content-type');
    if (contentType) headers.set('content-type', contentType);
    const accept = request.headers.get('accept');
    if (accept) headers.set('accept', accept);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const body = hasBody ? await request.arrayBuffer() : undefined;
    const upstream = await fetch(`${origin}${internalPath}${query}`, {
      method: request.method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: 'manual',
    });
    const responseHeaders = new Headers(HEADERS);
    const upstreamType = upstream.headers.get('content-type');
    if (upstreamType) responseHeaders.set('content-type', upstreamType);
    return new Response(await upstream.arrayBuffer(), {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    // トークン・キーはログに残さない。詳細も本文に出さない。
    console.error(
      '[ai-connect] API中継に失敗しました:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return plain(
      'いま接続できません。時間をおいて、もう一度試してください。\n',
      503,
    );
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}

export async function HEAD(
  request: Request,
  { params }: { params: Promise<{ key: string; path: string[] }> },
) {
  return handle(request, params);
}
