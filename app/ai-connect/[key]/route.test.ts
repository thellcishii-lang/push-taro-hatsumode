// app/ai-connect/[key]/route.test.ts
// 「一つのURL」接続形（GET /ai-connect/{key}）:
// - 有効な主催者キーでは、実イベントID入りのベースURL・キー・
//   ガイド全文入りの接続ドキュメントが返る
// - 有効な出店者・広告主キーでは、自分専用キー向けのドキュメントが返る
// - 無効・失効キーでは理由を分けず 404 だけを返し、何も漏らさない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findAiEditKeyEvent: vi.fn(),
  findExhibitorAiKey: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/app-origin', () => ({
  resolveAppOrigin: () => 'https://example.com',
}));
vi.mock('@/lib/event-ai-edit', () => ({
  findAiEditKeyEvent: mocks.findAiEditKeyEvent,
}));
vi.mock('@/lib/exhibitor-ai-key', () => ({
  findExhibitorAiKey: mocks.findExhibitorAiKey,
}));

import { GET } from './route';

function get(key: string) {
  return GET(new Request(`https://example.com/ai-connect/${key}`), {
    params: Promise.resolve({ key }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findAiEditKeyEvent.mockResolvedValue(null);
  mocks.findExhibitorAiKey.mockResolvedValue(null);
});

describe('GET /ai-connect/[key]（一つのURL接続形）', () => {
  it('有効な主催者キーではベースURL・キー・ガイド全文が1つで返る', async () => {
    mocks.findAiEditKeyEvent.mockResolvedValue({
      eventId: 'evt-1',
      keyId: 'aikey_1',
      label: '自宅のClaude',
    });
    const response = await get('organizer-key-123');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const body = await response.text();
    expect(body).toContain(
      'APIのベースURL: https://example.com/api/ai/v1/events/evt-1',
    );
    expect(body).toContain(
      'https://example.com/api/ai/v1/events/evt-1/setup-status',
    );
    expect(body).toContain('X-AI-Key: organizer-key-123');
    expect(body).toContain('ベースURLには私のイベントIDが入っています');
    expect(body).toContain('イベントIDやURLを推測したり組み立て直したりせず');
    // ガイド全文が続き、{eventId} は実IDに置き換え済み
    expect(body).toContain('はじめの進め方（ガイド付きセットアップ）');
    expect(body).not.toContain('/api/ai/v1/events/{eventId}');
    // 出店者キーの照合には進まない
    expect(mocks.findExhibitorAiKey).not.toHaveBeenCalled();
  });

  it('有効な出店者・広告主キーでは自分専用キー向けドキュメントが返る', async () => {
    mocks.findExhibitorAiKey.mockResolvedValue({
      eventId: 'evt-1',
      exhibitorId: 'shop-1',
      keyId: 'aikey_2',
      label: 'お店のAI',
    });
    const response = await get('exhibitor-key-456');
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain(
      '最初のアクセス先（APIのベースURL）: https://example.com/api/ai/v1/me',
    );
    expect(body).toContain('X-AI-Key: exhibitor-key-456');
    expect(body).toContain('出店者・広告主の自分専用キーで接続した AI へ');
    // 主催者向けの章は混ぜない
    expect(body).not.toContain('主催者キー）');
  });

  it('無効・失効キーでは 404 だけを返し、情報もキーも漏らさない', async () => {
    const response = await get('revoked-or-unknown-key');
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const body = await response.text();
    expect(body).toBe('Not found\n');
    expect(body).not.toContain('revoked-or-unknown-key');
    expect(body).not.toContain('evt-');
  });

  it('明らかに違う形のキーは照合せず 404', async () => {
    const response = await get('x'.repeat(201));
    expect(response.status).toBe(404);
    expect(mocks.findAiEditKeyEvent).not.toHaveBeenCalled();
    expect(mocks.findExhibitorAiKey).not.toHaveBeenCalled();
  });

  it('内部エラーでも詳細を出さない', async () => {
    mocks.findAiEditKeyEvent.mockRejectedValue(new Error('firestore down'));
    const response = await get('organizer-key-123');
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).toBe('Error\n');
    expect(body).not.toContain('firestore');
    expect(body).not.toContain('organizer-key-123');
  });
});
