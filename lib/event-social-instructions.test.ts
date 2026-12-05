// lib/event-social-instructions.test.ts
// サーバー側で AI に渡る指示文と、AI編集ガイドの SNS 案内の検証。
// 指示文は管理画面には表示されず、キュー確認 API のレスポンスでのみ返る。
import { describe, expect, it } from 'vitest';
import {
  buildSocialQueueInstructions,
  socialQueueEndpoints,
} from './event-social-instructions';
import { buildAiEditGuide } from './event-ai-edit-guide';

const endpoints = socialQueueEndpoints('https://example.com/', 'event-1');

describe('buildSocialQueueInstructions（サーバー側で渡る指示文）', () => {
  it('キュー確認URLと完了APIのURLテンプレートを含む', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      key: null,
      filters: [],
    });
    expect(text).toContain(
      'https://example.com/api/events/event-1/social-queue',
    );
    expect(text).toContain(
      'https://example.com/api/events/event-1/social-queue/{postId}/posted',
    );
  });

  it('連携キーとAI編集キーの両方のヘッダを案内する', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      key: null,
      filters: [],
    });
    expect(text).toContain('X-Queue-Key');
    expect(text).toContain('X-AI-Key');
  });

  it('確認フィルターをそのまま含む', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      key: null,
      filters: ['悪口・批判的な内容が含まれているもの'],
    });
    expect(text).toContain('- 悪口・批判的な内容が含まれているもの');
  });

  it('平文キーは差し込まない（プレースホルダで示す）', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      key: null,
      filters: [],
    });
    expect(text).toContain('＜あなたが持っているキー＞');
  });
});

describe('buildAiEditGuide（AI編集ガイドの SNS 案内）', () => {
  it('SNS投稿キューの確認先と、AI編集キーで確認できることを案内する', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('/social-queue');
    expect(guide).toContain('SNS投稿キュー');
    expect(guide).toContain('instructions');
  });
});
