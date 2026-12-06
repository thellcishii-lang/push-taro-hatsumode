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

  it('サイトの色（colors）の案内が入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    expect(guide).toContain('colors');
    expect(guide).toContain('registerButton');
    expect(guide).toContain('pageBackground');
    expect(guide).toContain('themeBox');
    expect(guide).toContain('chatBox');
    expect(guide).toContain('couponButton');
    // ベースカラーだけを指定し、濃淡は自動計算という決め
    expect(guide).toContain('自動で計算されます');
    // 主催者の指示があるときだけ変える決め
    expect(guide).toContain('主催者から指示があったときだけ変更してください');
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

  it('即時送信と削除の案内と、確認カードのルールが入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.pushSend).toBe(
      'https://example.com/api/ai/v1/events/evt-1/push/send',
    );
    // 即時送信のエンドポイントが表とプッシュの説明に入っている
    // （ガイド本文の {eventId} は URL エンコードされて出る）
    expect(guide).toContain(
      'POST https://example.com/api/ai/v1/events/%7BeventId%7D/push/send',
    );
    // 削除が各対象でできることが表に入っている
    expect(guide).toContain('お知らせの変更・削除');
    expect(guide).toContain('行事の変更・削除');
    expect(guide).toContain('説明ページの取得・変更・削除');
    expect(guide).toContain('クーポンの変更・公開/非公開・削除');
    // 確認カード＋明示的な承認のルール（推測の承認で実行しない）
    expect(guide).toContain('確認カードとして主催者に提示し');
    expect(guide).toContain('主催者が明示的に承認');
    expect(guide).toContain('主催者の承認を推測して実行してはいけません');
    // 取得記録があるクーポンは削除できない決め
    expect(guide).toContain('参拝者の取得記録が残っているクーポンは削除できません');
    // 契約・オプションはAIでは扱わない明記
    expect(guide).toContain('契約とオプション');
    expect(guide).toContain('AIでは扱いません');
    // 旧来の「削除はできません」「即時送信はできません」は残っていない
    expect(guide).not.toContain('削除はできません');
    expect(guide).not.toContain('即時送信はできません');
  });

  it('出店者の登録・変更・削除の案内と、ログイン情報の扱いが入っている', () => {
    const guide = buildAiEditGuide('https://example.com');
    const endpoints = aiEditEndpoints('https://example.com/', 'evt-1');
    expect(endpoints.exhibitors).toBe(
      'https://example.com/api/ai/v1/events/evt-1/exhibitors',
    );
    expect(endpoints.exhibitor).toBe(
      'https://example.com/api/ai/v1/events/evt-1/exhibitors/{exhibitorId}',
    );
    // できることの表に出店者が入っている
    expect(guide).toContain('出店者の取得・登録');
    expect(guide).toContain('出店者の取得・変更・削除');
    // ログイン情報は発行時しか分からず、そのまま正確に伝える決め
    expect(guide).toContain('accessCode');
    expect(guide).toContain('そのまま正確に伝えてください');
    // 履歴がある出店者は削除できない決め
    expect(guide).toContain(
      'クーポン・店舗課金・広告の履歴がある出店者は削除できません',
    );
    // 登録も確認カード＋明示的な承認が要る決め
    expect(guide).toContain('出店者の登録は、実行前に登録内容');
    expect(guide).toContain('確認カードとして主催者に提示し');
    // 出店者まわりは「現時点では扱えません」から外れている
    expect(guide).not.toContain('出店者のアカウントまわりも現時点では扱えません');
  });
});
