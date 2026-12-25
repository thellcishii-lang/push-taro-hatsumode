// AI連携URLの中継（/ai-connect/{token}/...、DX-taro と同じ入口）:
// - 続きにパスを付けると、サーバー側でキー復号して内部APIへ
//   X-AI-Key（SNS AI連携は X-Queue-Key）付きで中継する
//   （AI側にヘッダー不要）
// - 本文表示猶予（30分）を過ぎても中継は使える
// - 無効・失効は理由を区別しない404、HEAD・プリフェッチは404にしない
// - パス遡行は受け付けない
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

import { GET, HEAD, PATCH, POST, aiConnectInternalPath } from './route';
import { createAiConnectToken } from '@/lib/ai-connect-token';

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

function opened(bodyVisible = true) {
  return {
    kind: 'organizer',
    eventId: 'evt-1',
    keyId: 'aikey_0123456789abcdef01',
    key: 'organizer-key-plaintext',
    openedAt: new Date(),
    bodyVisible,
  };
}

function paramsFor(path: string[], token = organizerToken) {
  return { params: Promise.resolve({ key: token, path }) };
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.openAiConnectToken.mockReset();
  mocks.openAiConnectToken.mockResolvedValue(opened());
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('aiConnectInternalPath', () => {
  it('主催者は続きのパスを内部APIへ組み立てる', () => {
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'evt-1',
        path: ['setup-status'],
      }),
    ).toBe('/api/ai/v1/events/evt-1/setup-status');
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'evt-1',
        path: ['summary'],
      }),
    ).toBe('/api/ai/v1/events/evt-1');
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'evt-1',
        path: ['coupons', 'c1'],
      }),
    ).toBe('/api/ai/v1/events/evt-1/coupons/c1');
  });

  it('出店者・広告主は /me 配下へ組み立てる', () => {
    expect(
      aiConnectInternalPath({ kind: 'exhibitor', eventId: 'p', path: ['me'] }),
    ).toBe('/api/ai/v1/me');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['me', 'profile'],
      }),
    ).toBe('/api/ai/v1/me/profile');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['profile'],
      }),
    ).toBe('/api/ai/v1/me/profile');
    // 主催者向けの最初の一手でも404にせず所属情報を返す
    for (const path of [
      ['setup-status'],
      ['summary'],
      ['me', 'setup-status'],
      ['me', 'summary'],
    ]) {
      expect(
        aiConnectInternalPath({ kind: 'exhibitor', eventId: 'p', path }),
      ).toBe('/api/ai/v1/me');
    }
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['me', 'ad'],
      }),
    ).toBe('/api/ai/v1/me/ad');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['me', 'coupons', 'c1'],
      }),
    ).toBe('/api/ai/v1/me/coupons/c1');
    expect(
      aiConnectInternalPath({
        kind: 'exhibitor',
        eventId: 'p',
        path: ['me', 'images'],
      }),
    ).toBe('/api/ai/v1/me/images');
  });

  it('SNS AI連携はキュー確認と完了報告へ組み立てる', () => {
    for (const path of [['queue'], ['setup-status'], ['summary']]) {
      expect(
        aiConnectInternalPath({ kind: 'social', eventId: 'evt-1', path }),
      ).toBe('/api/events/evt-1/social-queue');
    }
    expect(
      aiConnectInternalPath({
        kind: 'social',
        eventId: 'evt-1',
        path: ['queue', 'post-1', 'posted'],
      }),
    ).toBe('/api/events/evt-1/social-queue/post-1/posted');
    expect(
      aiConnectInternalPath({ kind: 'social', eventId: 'evt-1', path: ['coupons'] }),
    ).toBeNull();
    expect(
      aiConnectInternalPath({
        kind: 'social',
        eventId: 'evt-1',
        path: ['queue', '..', 'posted'],
      }),
    ).toBeNull();
  });

  it('遡行・空セグメントは弾く', () => {
    expect(
      aiConnectInternalPath({
        kind: 'organizer',
        eventId: 'p',
        path: ['..', 'secret'],
      }),
    ).toBeNull();
    expect(
      aiConnectInternalPath({ kind: 'organizer', eventId: 'p', path: [''] }),
    ).toBeNull();
    expect(
      aiConnectInternalPath({ kind: 'organizer', eventId: 'p', path: [] }),
    ).toBeNull();
  });
});

describe('/ai-connect/[key]/[...path]（中継）', () => {
  it('setup-status はヘッダー無しで内部APIへ中継される', async () => {
    const res = await GET(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/setup-status`,
      ),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect((init.headers as Headers).get('x-ai-key')).toBe(
      'organizer-key-plaintext',
    );
  });

  it('内部ホストで開かれても中継先は http ループバックになる', async () => {
    const res = await GET(
      new Request(
        `https://0.0.0.0:8080/ai-connect/${organizerToken}/setup-status`,
      ),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://127.0.0.1:8080/api/ai/v1/events/evt-1/setup-status',
    );
  });

  it('本文表示猶予を過ぎても中継は使える', async () => {
    mocks.openAiConnectToken.mockResolvedValue(opened(false));
    const res = await GET(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/setup-status`,
      ),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(200);
  });

  it('POST の本文とクエリをそのまま中継する', async () => {
    const res = await POST(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/site-settings?target=preview`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ themeColor: '#123456' }),
        },
      ),
      paramsFor(['site-settings']),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/ai/v1/events/evt-1/site-settings?target=preview',
    );
    expect(init.method).toBe('POST');
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe(
      JSON.stringify({ themeColor: '#123456' }),
    );
  });

  it('出店者の /me/profile PATCH はヘッダー無しで中継される', async () => {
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
    const res = await PATCH(
      new Request(
        `https://example.com/ai-connect/${exhibitorToken}/me/profile`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ description: '焼きたてです' }),
        },
      ),
      paramsFor(['me', 'profile'], exhibitorToken),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/api/ai/v1/me/profile');
    expect(init.method).toBe('PATCH');
    expect((init.headers as Headers).get('x-ai-key')).toBe(
      'shop-key-plaintext',
    );
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe(
      JSON.stringify({ description: '焼きたてです' }),
    );
  });

  it('出店者の /setup-status は所属情報へ中継される', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'evt-1',
      keyId: 'aikey_0123456789abcdef02',
      key: 'shop-key-plaintext',
      exhibitorKind: 'advertiser',
      exhibitorId: 'ad-1',
      openedAt: new Date(),
      bodyVisible: false,
    });
    const res = await GET(
      new Request(
        `https://example.com/ai-connect/${exhibitorToken}/setup-status`,
      ),
      paramsFor(['setup-status'], exhibitorToken),
    );
    expect(res.status).toBe(200);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/api/ai/v1/me');
  });

  it('SNS AI連携の /queue は X-Queue-Key 付きでキュー確認へ中継される', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'social',
      eventId: 'evt-1',
      keyId: 'qkey_0123456789abcdef03',
      key: 'queue-key-plaintext',
      openedAt: new Date(),
      bodyVisible: false,
    });
    const res = await GET(
      new Request(`https://example.com/ai-connect/${socialToken}/queue`),
      paramsFor(['queue'], socialToken),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.com/api/events/evt-1/social-queue');
    expect((init.headers as Headers).get('x-queue-key')).toBe(
      'queue-key-plaintext',
    );
    expect((init.headers as Headers).get('x-ai-key')).toBeNull();
  });

  it('SNS AI連携の完了報告 POST も中継される', async () => {
    mocks.openAiConnectToken.mockResolvedValue({
      kind: 'social',
      eventId: 'evt-1',
      keyId: 'qkey_0123456789abcdef03',
      key: 'queue-key-plaintext',
      openedAt: new Date(),
      bodyVisible: true,
    });
    const res = await POST(
      new Request(
        `https://example.com/ai-connect/${socialToken}/queue/post-1/posted`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ postedUrl: 'https://example.com/p/1' }),
        },
      ),
      paramsFor(['queue', 'post-1', 'posted'], socialToken),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://example.com/api/events/evt-1/social-queue/post-1/posted',
    );
    expect(init.method).toBe('POST');
    expect((init.headers as Headers).get('x-queue-key')).toBe(
      'queue-key-plaintext',
    );
  });

  it('無効・失効は同じ404で中継しない', async () => {
    mocks.openAiConnectToken.mockResolvedValue(null);
    const res = await GET(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/setup-status`,
      ),
      paramsFor(['setup-status']),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HEAD・プリフェッチでは404にせず中継もしない', async () => {
    const head = await HEAD(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/setup-status`,
        { method: 'HEAD' },
      ),
      paramsFor(['setup-status']),
    );
    expect(head.status).toBe(200);

    const prefetch = await GET(
      new Request(
        `https://example.com/ai-connect/${organizerToken}/setup-status`,
        { headers: { 'sec-purpose': 'prefetch' } },
      ),
      paramsFor(['setup-status']),
    );
    expect(prefetch.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.openAiConnectToken).not.toHaveBeenCalled();
  });
});
