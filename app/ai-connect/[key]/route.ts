// app/ai-connect/[key]/route.ts
// AI連携URL（/ai-connect/{token}）。DX-taro と同じ入口の形:
// このURL自体が API ベースURLで、続きにパス（/setup-status 等）を
// 付けて叩く（中継は app/ai-connect/[key]/[...path]/route.ts、
// 認証ヘッダー不要）。ページ本文は最初に開いてから30分以内なら
// 何度でも開け、30分を過ぎると本文は表示されなくなるが、ベースURL
// での接続はキーが失効するまで使える（2026-12-24 石井さん:
// 「向こうは30分の猶予開けたから、それも足して」）。
//
// セキュリティ:
// - 認証はURL内のトークンそのもの。サーバー側で保存済みハッシュと
//   照合し、キー平文は本文表示猶予内の応答と内部中継でのみ使う。
// - 無効・未開封のまま24時間経過・失効済みは、理由を区別せず同じ
//   404 の平文だけを返す（提示されたトークンも本文に映さない）。
// - HEAD とプリフェッチ目的の GET では404にせず、開いた時刻も
//   記録しない（リンク確認で猶予を消費させない）。
// - noindex / nofollow、Cache-Control: no-store、Referrer-Policy:
//   no-referrer で、検索・キャッシュ・参照元にトークンを残さない。
// - 成功応答は Accept で出し分ける: text/html を求める取得系には
//   同じ本文を最小 HTML の <pre> で包んで返し、それ以外は text/plain。
import { db } from '@/lib/firebase-admin';
import {
  isLegacyAiConnectToken,
  openAiConnectToken,
  parseAiConnectToken,
} from '@/lib/ai-connect-token';
import {
  buildAiConnectionMessage,
  buildAiConnectUrl,
  buildExhibitorAiConnectionMessage,
  wrapAiConnectPageHtml,
} from '@/lib/event-ai-edit-guide';
import { resolveInternalOrigin, resolvePublicOrigin } from '@/lib/app-origin';
import {
  buildSocialQueueInstructions,
  socialQueueEndpoints,
} from '@/lib/event-social-instructions';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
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
  return new Response(body, { status, headers: HEADERS });
}

function page(request: Request, body: string): Response {
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  if (accept.includes('text/html')) {
    return new Response(wrapAiConnectPageHtml(body), {
      status: 200,
      headers: {
        ...HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        Vary: 'Accept',
      },
    });
  }
  return new Response(body, {
    status: 200,
    headers: { ...HEADERS, Vary: 'Accept' },
  });
}

function readToken(raw: string): string {
  try {
    return decodeURIComponent(raw ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * 現在の状態（セットアップ状況の要約）を本文の頭に入れるための取得。
 * 続きのパスを叩けない AI でも、開くだけで現状が分かる形にする
 * （DX-taro の教訓、2026-12-24）。取得に失敗しても本文は返す。
 */
async function fetchCurrentState(input: {
  origin: string;
  eventId: string;
  key: string;
}): Promise<string[]> {
  try {
    const res = await fetch(
      `${input.origin.replace(/\/+$/, '')}/api/ai/v1/events/${encodeURIComponent(input.eventId)}/setup-status`,
      {
        headers: { 'x-ai-key': input.key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      event?: { name?: unknown; status?: unknown };
      summary?: unknown;
      next?: { label?: unknown } | null;
    };
    const lines: string[] = [];
    if (typeof data.event?.name === 'string' && data.event.name) {
      lines.push(`イベント「${data.event.name}」`);
    }
    if (typeof data.summary === 'string' && data.summary) {
      lines.push(data.summary);
    }
    if (typeof data.next?.label === 'string' && data.next.label) {
      lines.push(`次に進める項目: ${data.next.label}`);
    }
    return lines;
  } catch {
    return [];
  }
}

/**
 * 出店者・広告主の現在の状態（所属とページの形）を本文の頭に入れる
 * ための取得。主催者の setup-status と同じ理由で、続きのパスを
 * 叩けない AI でも開くだけで「どのイベントの、どのお店・会社か」
 * が分かる形にする。取得に失敗したら空を返し、呼び出し側の
 * 立場だけの行に倒す。
 */
async function fetchExhibitorCurrentState(input: {
  origin: string;
  key: string;
  exhibitorKind: 'shop' | 'advertiser';
}): Promise<string[]> {
  try {
    const res = await fetch(
      `${input.origin.replace(/\/+$/, '')}/api/ai/v1/me`,
      {
        headers: { 'x-ai-key': input.key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      event?: { name?: unknown };
      exhibitor?: {
        kind?: unknown;
        name?: unknown;
        pageStyle?: unknown;
        lpMissing?: unknown;
      };
    };
    const eventName =
      typeof data.event?.name === 'string' ? data.event.name.trim() : '';
    const exhibitorName =
      typeof data.exhibitor?.name === 'string'
        ? data.exhibitor.name.trim()
        : '';
    if (!exhibitorName) return [];
    const role = input.exhibitorKind === 'advertiser' ? '広告主' : '出店者';
    const lines: string[] = [
      eventName
        ? `イベント「${eventName.slice(0, 120)}」の${role}「${exhibitorName.slice(0, 120)}」として接続しています`
        : `${role}「${exhibitorName.slice(0, 120)}」として接続しています`,
    ];
    if (data.exhibitor?.pageStyle === 'lp') {
      const missing = Array.isArray(data.exhibitor.lpMissing)
        ? data.exhibitor.lpMissing.filter(
            (item): item is string =>
              typeof item === 'string' && item.trim() !== '',
          )
        : [];
      lines.push(
        missing.length > 0
          ? `ページの形: LP風（必須項目の不足: ${missing.join('、')}）`
          : 'ページの形: LP風（必須項目はそろっています）',
      );
    } else if (data.exhibitor?.pageStyle === 'basic') {
      lines.push('ページの形: ベーシック');
    }
    return lines;
  } catch {
    return [];
  }
}

/**
 * SNS AI連携の現在の状態（投稿待ち件数）と確認フィルターを本文の頭に
 * 入れるための取得。キュー確認 API を内部 origin へ X-Queue-Key 付きで
 * 叩く。取得に失敗しても本文は返す（状態・フィルターは空）。
 */
async function fetchSocialState(input: {
  origin: string;
  eventId: string;
  key: string;
}): Promise<{ currentState: string[]; filters: string[] }> {
  try {
    const res = await fetch(
      `${input.origin.replace(/\/+$/, '')}/api/events/${encodeURIComponent(input.eventId)}/social-queue`,
      {
        headers: { 'x-queue-key': input.key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return { currentState: [], filters: [] };
    const data = (await res.json()) as {
      posts?: unknown[];
      filters?: unknown[];
    };
    const count = Array.isArray(data.posts) ? data.posts.length : 0;
    const filters = Array.isArray(data.filters)
      ? data.filters.filter(
          (item): item is string =>
            typeof item === 'string' && item.trim() !== '',
        )
      : [];
    return {
      currentState: [`SNS投稿待ち: ${count}件`],
      filters,
    };
  } catch {
    return { currentState: [], filters: [] };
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
 * HEAD では404にしない（リンク確認系に「link dead」と言わせない）。
 * 本文は返さず、開いた時刻も記録しない。
 */
export async function HEAD(
  _request: Request,
  _context: { params: Promise<{ key: string }> },
) {
  return new Response(null, { status: 200, headers: HEADERS });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key: rawToken } = await params;
  const token = readToken(rawToken);
  if (!parseAiConnectToken(token) && !isLegacyAiConnectToken(token)) {
    return plain(NOT_FOUND_BODY, 404);
  }
  // プリフェッチ・プリレンダー目的の取得では404にせず、開いた時刻も
  // 記録しない（本文は返さない）。
  if (isPrefetch(request)) {
    return plain('', 200);
  }

  // 本文・配布用URLには公開 origin だけを使う。request.url の origin は
  // App Hosting 内部ホスト（0.0.0.0:8080）になることがあり、そのまま
  // 出すと AI が接続できない（2026-12-24 実機報告）。
  const origin = resolvePublicOrigin(request);
  // 現在の状態の内部取得だけは内部 origin でよい（外部には出ない）。
  const internalOrigin = resolveInternalOrigin(request);
  const connectUrl = buildAiConnectUrl(origin, token);

  try {
    const opened = await openAiConnectToken(db, token);
    if (!opened) {
      return plain(NOT_FOUND_BODY, 404);
    }
    const exhibitorState =
      opened.kind === 'exhibitor'
        ? await fetchExhibitorCurrentState({
            origin: internalOrigin,
            key: opened.key,
            exhibitorKind: opened.exhibitorKind ?? 'shop',
          })
        : [];
    const socialState =
      opened.kind === 'social'
        ? await fetchSocialState({
            origin: internalOrigin,
            eventId: opened.eventId,
            key: opened.key,
          })
        : { currentState: [] as string[], filters: [] as string[] };
    const currentState =
      opened.kind === 'organizer'
        ? await fetchCurrentState({
            origin: internalOrigin,
            eventId: opened.eventId,
            key: opened.key,
          })
        : opened.kind === 'social'
          ? socialState.currentState
          : exhibitorState.length > 0
            ? exhibitorState
            : [
                `${opened.exhibitorKind === 'advertiser' ? '広告主' : '出店者'}として接続しています（イベントID: ${opened.eventId}${opened.exhibitorId ? `、${opened.exhibitorKind === 'advertiser' ? '広告主' : '出店者'}ID: ${opened.exhibitorId}` : ''}）`,
              ];
    if (!opened.bodyVisible) {
      // 本文表示猶予（最初に開いてから30分）を過ぎた後は、キー入りの
      // 本文は出さない。ベースURLでの接続は失効まで使えることと、
      // 最初の一手・ガイドURLだけを伝える。
      const firstPath =
        opened.kind === 'organizer'
          ? '/setup-status'
          : opened.kind === 'social'
            ? '/queue'
            : '/me';
      return page(
        request,
        [
          '接続できています。Push-taro 初詣 AI窓口につながりました。',
          ...(currentState.length > 0
            ? ['', '現在の状態:', ...currentState.map((line) => `- ${line}`)]
            : []),
          '',
          'この連携URLの本文表示期間（最初に開いてから30分）を過ぎたため、本文は表示されません。',
          `APIベースURLはこのURLそのものです: ${connectUrl}`,
          'このベースURLの続きにパスを付けて叩いてください。認証ヘッダーは不要です（URL自体が鍵です）。',
          `まず GET ${connectUrl}${firstPath} を叩いて接続を確認してください。`,
          opened.kind === 'social'
            ? 'Instagramへの実際の投稿ができるのは Muse だけです。この連携は Muse で行ってください。'
            : `接続ガイド: ${origin.replace(/\/+$/, '')}/ai-edit-guide`,
          '',
        ].join('\n'),
      );
    }
    if (opened.kind === 'social') {
      return page(
        request,
        buildSocialQueueInstructions({
          endpoints: socialQueueEndpoints(origin, opened.eventId),
          connectUrl,
          key: opened.key,
          filters: socialState.filters,
          currentState,
        }),
      );
    }
    if (opened.kind === 'organizer') {
      return page(
        request,
        buildAiConnectionMessage({
          origin,
          eventId: opened.eventId,
          key: opened.key,
          connectUrl,
          currentState,
        }),
      );
    }
    return page(
      request,
      buildExhibitorAiConnectionMessage({
        origin,
        kind: opened.exhibitorKind ?? 'shop',
        key: opened.key,
        eventId: opened.eventId,
        exhibitorId: opened.exhibitorId ?? null,
        connectUrl,
        currentState,
      }),
    );
  } catch (error) {
    // トークンはログに残さない。詳細も本文に出さない。
    console.error(
      '[ai-connect] 接続情報の取得に失敗しました:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return plain(
      'いま接続情報を取得できません。時間をおいて、もう一度このURLを開いてください。\n',
      503,
    );
  }
}
