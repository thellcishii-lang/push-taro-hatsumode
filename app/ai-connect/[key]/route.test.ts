// app/ai-connect/[key]/route.test.ts
// AI連携URL（/ai-connect/{token}、DX-taro と同じ入口）:
// - 本文表示猶予内（最初に開いてから30分）の主催者では、接続できて
//   いること・ガイドURL・APIベースURL＝連携URL自体（ヘッダー不要）・
//   最初の一手・ヘッダー形式の代替・30分猶予の注意が返る。
//   出店者・広告主も同じ形（お店用／広告用の文面）。
//   SNS AI連携も同じ形（投稿待ち件数・振り分け・フィルター入り）。
// - 猶予を過ぎるとキー入りの本文は出ず、ベースURLでの接続案内だけ返る
// - 未開封のまま24時間経過・失効済み・無効は理由を区別しない 404
// - HEAD とプリフェッチ目的の GET では404にせず、開いた時刻も記録しない
// - noindex / no-store 等のヘッダが付く
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  openAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/ai-connect-token', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/ai-connect-token')>();
  return {
    ...original,
    openAiConnectToken: mocks.openAiConnectToken,
  };
});

import { GET, HEAD } from './route';
import { createAiConnectToken } from '@/lib/ai-connect-token';
import {
  buildAiConnectionMessage,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';

const organizerToken = createAiConnectToken({
  kind: 'organizer',
  eventId: 'evt-1',
  keyId: 'aikey_0123456789abcdef01',
  key: 'organizer-key-plaintext',
}).token;
const socialToken = createAiConnectToken({
  kind: 'social',
  eventId: 'evt-1',
  keyId: 'qkey_0123456789abcdef03',
  key: 'queue-key-plaintext',
}).token;
const exhibitorToken = createAiConnectToken({
  kind: 'exhibitor',
  eventId: 'evt-1',
  keyId: 'aikey_0123456789abcdef02',
  key: 'shop-key-plaintext',
}).token;

function requestFor(token: string, init?: RequestInit) {
  return new Request(`https://example.com/ai-connect/${token}`, init);
}

function paramsFor(token: string) {
  return { params: Promise.resolve({ key: token }) };
}

const STATE_LINES = [
  'イベント「森里神社」',
  'セットアップは 2/7 項目（必須）まで進んでいます。次は「トップ画像」です。',
  '次に進める項目: トップ画像',
];

beforeEach(() => {
  mocks.openAiConnectToken.mockReset();
  mocks.openAiConnectToken.mockResolvedValue(null);
  // 現在の状態（setup-status）の内部取得
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          event: { id: 'evt-1', name: '森里神社', status: 'active' },
          summary:
            'セットアップは 2/7 項目（必須）まで進んでいます。次は「トップ画像」です。',
          next: { label: 'トップ画像' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /ai-connect/[key]（連携URL）', () => {
  it('本文表示猶予内の主催者ではDX形の本文が返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef01',
      key: 'organizer-key-plaintext',
      openedAt: new Date(),
      bodyVisible: true,
    });

    const res = await GET(requestFor(organizerToken), paramsFor(organizerToken));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    // 本文はDX形の接続文面（ガイド全文は付かない）
    expect(body).toBe(
      buildAiConnectionMessage({
        origin: 'https://example.com',
        eventId: 'evt-1',
        key: 'organizer-key-plaintext',
        connectUrl: `https://example.com/ai-connect/${organizerToken}`,
        currentState: STATE_LINES,
      }),
    );
    expect(body).not.toContain('# Push-taro');
    expect(body).not.toContain('できること（エンドポイント）');
    expect(body).toContain('接続できています');
    // 本文の頭に現在の状態が入る（開くだけで現状が分かる）
    expect(body.indexOf('現在の状態:')).toBeLessThan(
      body.indexOf('特設サイトづくりと編集をお願いします'),
    );
    expect(body).toContain('イベント「森里神社」');
    expect(body).toContain('認証ヘッダーは不要です');
    expect(body).toContain(`/ai-connect/${organizerToken}/setup-status`);
    expect(body).toContain('30分以内なら何度でも開けます');
  });

  it('内部ホストで開かれても本文のURLは公開 origin になる', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef01',
      key: 'organizer-key-plaintext',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const res = await GET(
      new Request(`https://0.0.0.0:8080/ai-connect/${organizerToken}`),
      paramsFor(organizerToken),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain('0.0.0.0');
    expect(body).toContain(
      'https://push-taro-hatsumode--push-taro-hatsumode.asia-east1.hosted.app/ai-connect/',
    );
  });

  it('本文表示猶予内の出店者ではお店用の本文が返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef02',
      key: 'shop-key-plaintext',
      exhibitorKind: 'shop',
      openedAt: new Date(),
      bodyVisible: true,
    });

    const res = await GET(requestFor(exhibitorToken), paramsFor(exhibitorToken));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toBe(
      buildExhibitorAiConnectionMessage({
        origin: 'https://example.com',
        kind: 'shop',
        key: 'shop-key-plaintext',
        eventId: 'evt-1',
        exhibitorId: null,
        connectUrl: `https://example.com/ai-connect/${exhibitorToken}`,
        currentState: ['出店者として接続しています（イベントID: evt-1）'],
      }),
    );
    expect(body).not.toContain('# Push-taro');
    expect(body).toContain(`/ai-connect/${exhibitorToken}/me`);
  });

  it('本文表示猶予内の広告主では広告用の本文が返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef02',
      key: 'ad-key-plaintext',
      exhibitorKind: 'advertiser',
      openedAt: new Date(),
      bodyVisible: true,
    });

    const res = await GET(requestFor(exhibitorToken), paramsFor(exhibitorToken));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toBe(
      buildExhibitorAiConnectionMessage({
        origin: 'https://example.com',
        kind: 'advertiser',
        key: 'ad-key-plaintext',
        eventId: 'evt-1',
        exhibitorId: null,
        connectUrl: `https://example.com/ai-connect/${exhibitorToken}`,
        currentState: ['広告主として接続しています（イベントID: evt-1）'],
      }),
    );
    expect(body).toContain('私の広告（Push-taro 初詣）');
  });

  it('出店者の本文の頭にイベント名・お店名・ページの形が入る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef02',
      key: 'shop-key-plaintext',
      exhibitorKind: 'shop',
      exhibitorId: 'shop-1',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          event: { id: 'evt-1', name: '森里神社' },
          exhibitor: {
            id: 'shop-1',
            kind: 'shop',
            name: 'たこ焼き森里',
            pageStyle: 'lp',
            lpMissing: ['営業時間', '出店場所'],
          },
          scope: ['profile', 'coupons'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await GET(requestFor(exhibitorToken), paramsFor(exhibitorToken));
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://example.com/api/ai/v1/me');
    expect((init.headers as Record<string, string>)['x-ai-key']).toBe(
      'shop-key-plaintext',
    );
    expect(body).toContain(
      'イベント「森里神社」の出店者「たこ焼き森里」として接続しています',
    );
    expect(body).toContain(
      'ページの形: LP風（必須項目の不足: 営業時間、出店場所）',
    );
    expect(body.indexOf('現在の状態:')).toBeLessThan(
      body.indexOf('ページ編集をお願いします'),
    );
  });

  it('Accept: text/html では同じ本文がHTMLで返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef01',
      key: 'organizer-key-plaintext',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const res = await GET(
      requestFor(organizerToken, {
        headers: { accept: 'text/html,application/xhtml+xml' },
      }),
      paramsFor(organizerToken),
    );
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    // <pre> の中身は平文版と同じ本文
    const pre = body.match(/<pre>([\s\S]*)<\/pre>/)?.[1] ?? '';
    expect(
      pre
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    ).toBe(
      buildAiConnectionMessage({
        origin: 'https://example.com',
        eventId: 'evt-1',
        key: 'organizer-key-plaintext',
        connectUrl: `https://example.com/ai-connect/${organizerToken}`,
        currentState: STATE_LINES,
      }),
    );
    expect(body).not.toContain('<title');
    expect(mocks.openAiConnectToken).toHaveBeenCalledTimes(1);
  });

  it('Accept: text/html でも404は同じ平文で、理由を区別しない', async () => {
    const res = await GET(
      requestFor(organizerToken, { headers: { accept: 'text/html' } }),
      paramsFor(organizerToken),
    );
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(body).toContain('この連携URLは使えません');
    expect(body).not.toContain(organizerToken);
  });

  it('未開封のまま24時間経過・失効済みは同じ404で、情報を漏らさない', async () => {
    const res = await GET(requestFor(organizerToken), paramsFor(organizerToken));
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(body).toContain('この連携URLは使えません');
    expect(body).toContain('発行から24時間が過ぎた');
    expect(body).not.toContain(organizerToken);
    expect(body).not.toContain('X-AI-Key');
    expect(body).not.toContain('/api/ai/v1/events/');
  });

  it('形から外れる値（旧形式の生キー含む）は照合せず404になる', async () => {
    const res = await GET(
      requestFor('raw-key-plaintext'),
      paramsFor('raw-key-plaintext'),
    );
    expect(res.status).toBe(404);
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('プリフェッチ目的のGETでは404にせず、開いた時刻も記録しない', async () => {
    const res = await GET(
      requestFor(organizerToken, {
        headers: { 'sec-purpose': 'prefetch;anonymous-client-ip' },
      }),
      paramsFor(organizerToken),
    );
    expect(res.status).toBe(200);
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('本文表示猶予を過ぎたらキー入り本文は出ず、接続案内だけ返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef01',
      key: 'organizer-key-plaintext',
      openedAt: new Date(Date.now() - 31 * 60 * 1000),
      bodyVisible: false,
    });
    const res = await GET(requestFor(organizerToken), paramsFor(organizerToken));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain('接続できています');
    expect(body).toContain('現在の状態:');
    expect(body).toContain('本文表示期間（最初に開いてから30分）を過ぎた');
    expect(body).toContain(`/ai-connect/${organizerToken}/setup-status`);
    expect(body).not.toContain('organizer-key-plaintext');
    expect(body).not.toContain('X-AI-Key');
  });

  it('本文表示猶予内のSNS AI連携では投稿待ち件数入りの本文が返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'social',
      eventId: 'evt-1',
      keyId: 'qkey_0123456789abcdef03',
      key: 'queue-key-plaintext',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain('/api/events/evt-1/social-queue');
      expect(
        (init?.headers as Record<string, string>)['x-queue-key'],
      ).toBe('queue-key-plaintext');
      return new Response(
        JSON.stringify({
          posts: [{ id: 'post-1' }, { id: 'post-2' }],
          filters: ['悪口・批判的な内容が含まれているもの'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await GET(requestFor(socialToken), paramsFor(socialToken));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body.startsWith('接続できています。')).toBe(true);
    expect(body).toContain('現在の状態:');
    expect(body).toContain('SNS投稿待ち: 2件');
    expect(body).toContain(`/ai-connect/${socialToken}/queue`);
    expect(body).toContain(`/ai-connect/${socialToken}/queue/{postId}/posted`);
    expect(body).toContain('Instagramへの実際の投稿ができるのは Muse だけです');
    expect(body).toContain('- 悪口・批判的な内容が含まれているもの');
    expect(body).toContain('X-Queue-Key: queue-key-plaintext');
    expect(body).toContain('X-AI-Key');
  });

  it('SNS AI連携で本文表示猶予を過ぎたらキー入り本文は出ず、/queue 案内だけ返る', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'social',
      eventId: 'evt-1',
      keyId: 'qkey_0123456789abcdef03',
      key: 'queue-key-plaintext',
      openedAt: new Date(Date.now() - 31 * 60 * 1000),
      bodyVisible: false,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ posts: [], filters: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const res = await GET(requestFor(socialToken), paramsFor(socialToken));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain('接続できています');
    expect(body).toContain('SNS投稿待ち: 0件');
    expect(body).toContain(`/ai-connect/${socialToken}/queue`);
    expect(body).toContain('Instagramへの実際の投稿ができるのは Muse だけです');
    expect(body).not.toContain('queue-key-plaintext');
    expect(body).not.toContain('X-Queue-Key');
  });

  it('障害が起きても詳細やトークンを漏らさない', async () => {
    mocks.openAiConnectToken.mockRejectedValue(
      new Error('firestore down'),
    );
    const res = await GET(requestFor(organizerToken), paramsFor(organizerToken));
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(body).not.toContain(organizerToken);
    expect(body).not.toContain('firestore down');
  });
});

describe('HEAD /ai-connect/[key]（連携URL）', () => {
  it('HEADでは404にせず、本文も返さず、開いた時刻も記録しない', async () => {
    const res = await HEAD(requestFor(organizerToken), paramsFor(organizerToken));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });

  it('形から外れるトークンのHEADでも404にしない', async () => {
    const res = await HEAD(requestFor('nope'), paramsFor('nope'));
    expect(res.status).toBe(200);
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });
});
