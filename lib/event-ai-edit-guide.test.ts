// lib/event-ai-edit-guide.test.ts
// AI編集の接続ガイド／接続メッセージの組み立て関数のテスト。
import { describe, expect, it } from 'vitest';
import {
  aiEditEndpoints,
  buildAiConnectionMessage,
  buildAiEditGuide,
} from './event-ai-edit-guide';

describe('buildAiConnectionMessage（AIへの接続メッセージ）', () => {
  it('ベースURL・ガイドURL・キーが1つの文に入る', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com/',
      eventId: 'evt-1',
      key: 'ai-key-123',
    });
    expect(message).toContain('https://example.com/ai-edit-guide');
    expect(message).toContain(
      'https://example.com/api/ai/v1/events/evt-1',
    );
    expect(message).toContain('X-AI-Key: ai-key-123');
  });

  it('キーが無い場合はプレースホルダになり、平文は入らない', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'evt-1',
      key: null,
    });
    expect(message).toContain('＜管理画面で発行したAI編集キー＞');
  });

  it('イベントIDはURLエンコードされる', () => {
    const message = buildAiConnectionMessage({
      origin: 'https://example.com',
      eventId: 'a/b',
      key: 'k',
    });
    expect(message).toContain('/api/ai/v1/events/a%2Fb');
  });
});

describe('buildAiEditGuide（接続ガイド本文）', () => {
  it('ガイド自体にはキーを載せない', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('AI編集');
    expect(guide).toContain('X-AI-Key');
    expect(guide).not.toContain('ai-key-123');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.summary).toBe(
      'https://example.com/api/ai/v1/events/evt-1',
    );
  });

  it('イベントIDはキーからの発見で得る案内になっている', () => {
    const guide = buildAiEditGuide('https://example.com');
    // 発見エンドポイント（eventId 不要）が接続手順の入口になっている
    expect(guide).toContain('GET https://example.com/api/ai/v1/events');
    // 主催者にイベントIDを確認させる案内は残っていない
    expect(guide).not.toContain('主催者に確認してください');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.events).toBe('https://example.com/api/ai/v1/events');
  });
});
