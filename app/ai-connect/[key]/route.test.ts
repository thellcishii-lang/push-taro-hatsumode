// app/ai-connect/[key]/route.test.ts
// AI連携URL（GET /ai-connect/{token}、1回限り・24時間期限）:
// - 有効なトークンでは、元の接続メッセージそのものだけが返る
//   （見出し・説明・ガイド全文など余計なものは足さない）
// - HTML を受け付ける取得系には、同じ本文を <pre> に入れたHTMLで返す
// - 消費済み・期限切れ・失効・不存在は理由を分けず 404 だけを返す
// - HEAD・先読み（prefetch）・リンクプレビューでは消費しない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  consumeAiConnectToken: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/app-origin', () => ({
  resolveAppOrigin: () => 'https://example.com',
}));
vi.mock('@/lib/ai-connect-token', () => ({
  consumeAiConnectToken: mocks.consumeAiConnectToken,
}));

import { GET, HEAD } from './route';
import {
  buildAiConnectionMessage,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';

function get(token: string, headers: Record<string, string> = {}) {
  return GET(
    new Request(`https://example.com/ai-connect/${token}`, { headers }),
    { params: Promise.resolve({ key: token }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consumeAiConnectToken.mockResolvedValue(null);
});

describe('GET /ai-connect/[key]（1回限りAI連携URL）', () => {
  it('有効な主催者トークンでは元の接続メッセージそのものだけが返る', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      key: 'organizer-key-123',
      exhibitorId: null,
      exhibitorKind: null,
    });
    const response = await get('organizer-token-123');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const body = await response.text();
    // 本文は接続メッセージと完全一致（見出し・説明・ガイド全文なし）
    expect(body).toBe(
      buildAiConnectionMessage({
        origin: 'https://example.com',
        eventId: 'evt-1',
        key: 'organizer-key-123',
      }),
    );
    expect(body).toContain('- イベントID: evt-1');
    expect(body).toContain('- 認証ヘッダ: X-AI-Key: organizer-key-123');
    expect(body).not.toContain('#');
    expect(body).not.toContain('できること（エンドポイント）');
  });

  it('HTMLを受け付ける取得系には同じ本文をHTMLで返し、消費は1回だけ', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      key: 'organizer-key-123',
      exhibitorId: null,
      exhibitorKind: null,
    });
    const response = await get('organizer-token-123', {
      accept: 'text/html,application/xhtml+xml',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const body = await response.text();
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: 'organizer-key-123',
    });
    // <pre> の中身は接続メッセージそのもの（見える文は同一）
    expect(body).toContain(`<pre>${message}</pre>`);
    expect(body).toContain('name="robots" content="noindex, nofollow"');
    expect(body).not.toContain('<title>');
    expect(mocks.consumeAiConnectToken).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['shop', '出店者ID'],
    ['advertiser', '広告主ID'],
  ] as const)(
    '有効な%sトークンでは元の接続メッセージそのものだけが返る',
    async (exhibitorKind, idLabel) => {
      mocks.consumeAiConnectToken.mockResolvedValue({
        kind: 'exhibitor',
        eventId: 'evt-1',
        key: 'exhibitor-key-456',
        exhibitorId: 'exh-9',
        exhibitorKind,
      });
      const response = await get('exhibitor-token-456');
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toBe(
        buildExhibitorAiConnectionMessage({
          origin: 'https://example.com',
          kind: exhibitorKind,
          key: 'exhibitor-key-456',
          eventId: 'evt-1',
          exhibitorId: 'exh-9',
        }),
      );
      expect(body).toContain('- イベントID: evt-1');
      expect(body).toContain(`- ${idLabel}: exh-9`);
      expect(body).toContain('- 認証ヘッダ: X-AI-Key: exhibitor-key-456');
      expect(body).not.toContain('#');
      expect(body).not.toContain('できること（エンドポイント）');
    },
  );

  it('消費済み・期限切れ・失効・不存在は 404 だけを返し、何も漏らさない', async () => {
    const response = await get('used-or-expired-token');
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const body = await response.text();
    expect(body).toBe('Not found\n');
    expect(body).not.toContain('used-or-expired-token');
    expect(body).not.toContain('evt-');
  });

  it('明らかに違う形のトークンは照合せず 404', async () => {
    const response = await get('x'.repeat(201));
    expect(response.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('先読み（prefetch）では消費しない', async () => {
    const response = await get('some-token', { 'sec-purpose': 'prefetch' });
    expect(response.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('リンクプレビュー取得では消費しない', async () => {
    const response = await get('some-token', {
      'user-agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not found\n');
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('HTMLを受け付ける取得系でも404は同じ形', async () => {
    const response = await get('used-or-expired-token', {
      accept: 'text/html',
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe('Not found\n');
  });

  it('HEAD では消費しない', async () => {
    const response = await HEAD();
    expect(response.status).toBe(404);
    expect(mocks.consumeAiConnectToken).not.toHaveBeenCalled();
  });

  it('内部エラーでも詳細を出さない', async () => {
    mocks.consumeAiConnectToken.mockRejectedValue(new Error('firestore down'));
    const response = await get('organizer-token-123');
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).toBe('Error\n');
    expect(body).not.toContain('firestore');
    expect(body).not.toContain('organizer-token-123');
  });
});
