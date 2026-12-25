// lib/event-social-instructions.test.ts
// サーバー側で AI に渡る指示文と、AI編集ガイドの SNS 案内の検証。
// 指示文は管理画面には表示されず、連携URL本文とキュー確認 API の
// レスポンスでのみ返る（2026-12-25 URL発行の形へ）。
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

describe('buildSocialQueueInstructions（連携URL本文）', () => {
  const connectUrl = 'https://example.com/ai-connect/TOKEN';

  it('接続確認と現在の状態が冒頭に入る', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      connectUrl,
      filters: [],
      currentState: ['SNS投稿待ち: 2件'],
    });
    expect(text.startsWith('接続できています。')).toBe(true);
    expect(text).toContain('SNS投稿待ち: 2件');
    expect(text.indexOf('現在の状態:')).toBeLessThan(
      text.indexOf('私のイベントの「SNS AI連携」'),
    );
  });

  it('連携URL自体がAPIベースで、続きパス・振り分け・Claudeだけの明記を含む', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      connectUrl,
      filters: ['悪口・批判的な内容が含まれているもの'],
    });
    expect(text).toContain(`APIベースURL: ${connectUrl}`);
    expect(text).toContain('認証ヘッダーは不要です');
    expect(text).toContain(`GET ${connectUrl}/queue`);
    expect(text).toContain(`POST ${connectUrl}/queue/{postId}/posted`);
    expect(text).toContain('すべて Threads に出す。Instagram に出すのは画像付きのものだけ');
    expect(text).toContain('- 悪口・批判的な内容が含まれているもの');
    expect(text).toContain('Instagramへの実際の投稿ができるのは Muse だけです');
    expect(text).toContain('朝・昼・夜');
    expect(text).toContain('postedUrl');
    expect(text).toContain('30分');
  });

  it('キーがある場合は代替（ヘッダー形式）とAI編集キーの案内が入る', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      connectUrl,
      key: 'queue-key-plaintext',
      filters: [],
    });
    expect(text).toContain('X-Queue-Key: queue-key-plaintext');
    expect(text).toContain('X-AI-Key');
    expect(text).toContain(
      'https://example.com/api/events/event-1/social-queue',
    );
    expect(text).toContain(
      'https://example.com/api/events/event-1/social-queue/{postId}/posted',
    );
  });

  it('キーが無い場合はヘッダー形式を出さない', () => {
    const text = buildSocialQueueInstructions({
      endpoints,
      connectUrl,
      key: null,
      filters: [],
    });
    expect(text).not.toContain('X-Queue-Key');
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
