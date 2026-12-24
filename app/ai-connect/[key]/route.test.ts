// app/ai-connect/[key]/route.test.ts
// AI連携URL（GET /ai-connect/{token}、1回限り・24時間期限）:
// - 有効な主催者トークンでは、実イベントID入りのベースURL・キー・
//   ガイド全文入りの接続ドキュメントが返る
// - 有効な出店者・広告主トークンでは、自分専用キー向けのドキュメントが返る
// - 消費済み・期限切れ・失効・不存在は理由を分けず 404 だけを返す
// - HEAD・先読み（prefetch）では消費しない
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
  it('有効な主催者トークンではベースURL・キー・ガイド全文が1つで返る', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'organizer',
      eventId: 'evt-1',
      key: 'organizer-key-123',
    });
    const response = await get('organizer-token-123');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const body = await response.text();
    expect(body).toContain(
      'APIのベースURL: https://example.com/api/ai/v1/events/evt-1',
    );
    expect(body).toContain('X-AI-Key: organizer-key-123');
    // ガイド全文が続き、{eventId} は実IDに置き換え済み
    expect(body).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(body).not.toContain('/api/ai/v1/events/{eventId}');
  });

  it('有効な出店者・広告主トークンでは自分専用キー向けドキュメントが返る', async () => {
    mocks.consumeAiConnectToken.mockResolvedValue({
      kind: 'exhibitor',
      eventId: 'evt-1',
      key: 'exhibitor-key-456',
    });
    const response = await get('exhibitor-token-456');
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain(
      '最初のアクセス先（APIのベースURL）: https://example.com/api/ai/v1/me',
    );
    expect(body).toContain('X-AI-Key: exhibitor-key-456');
    expect(body).toContain('出店者・広告主の自分専用キーで接続した AI へ');
    expect(body).not.toContain('主催者キー）');
  });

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
