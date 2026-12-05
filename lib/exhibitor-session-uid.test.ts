// lib/exhibitor-session-uid.test.ts
// 出店者セッションの合成 uid の組み立て・分解。
// 同じメールアドレスの出店者が複数イベントに登録されていても、
// セッションは (イベント, 出店者) の組で分かれることの土台を守る。
import { describe, expect, it } from 'vitest';
import {
  exhibitorSessionUid,
  isExhibitorSessionForEvent,
  parseExhibitorSessionUid,
} from './exhibitor-session-uid';

describe('exhibitorSessionUid / parseExhibitorSessionUid', () => {
  it('組み立てと分解が往復する', () => {
    const uid = exhibitorSessionUid('event-1', 'exhibitor-1');
    expect(uid).toBe('exhibitor:event-1:exhibitor-1');
    expect(parseExhibitorSessionUid(uid)).toEqual({
      eventId: 'event-1',
      exhibitorId: 'exhibitor-1',
    });
  });

  it('イベントが違えば uid も別物になる', () => {
    expect(exhibitorSessionUid('event-A', 'exhibitor-1')).not.toBe(
      exhibitorSessionUid('event-B', 'exhibitor-1'),
    );
  });

  it('出店者セッションでない uid は null', () => {
    expect(parseExhibitorSessionUid(null)).toBeNull();
    expect(parseExhibitorSessionUid(undefined)).toBeNull();
    expect(parseExhibitorSessionUid('')).toBeNull();
    // 主催者・参拝者など通常の Auth uid
    expect(parseExhibitorSessionUid('b83AwotzfcYOnbGOaSDmLS0XKAi2')).toBeNull();
    // 形が崩れているもの
    expect(parseExhibitorSessionUid('exhibitor:event-1')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor::exhibitor-1')).toBeNull();
    expect(parseExhibitorSessionUid('exhibitor:event-1:')).toBeNull();
  });
});

describe('isExhibitorSessionForEvent', () => {
  it('自分のイベントのセッションだけ true', () => {
    const uidA = exhibitorSessionUid('event-A', 'exhibitor-1');
    expect(isExhibitorSessionForEvent(uidA, 'event-A')).toBe(true);
    expect(isExhibitorSessionForEvent(uidA, 'event-B')).toBe(false);
    expect(isExhibitorSessionForEvent(null, 'event-A')).toBe(false);
    expect(isExhibitorSessionForEvent('some-plain-uid', 'event-A')).toBe(
      false,
    );
  });
});
