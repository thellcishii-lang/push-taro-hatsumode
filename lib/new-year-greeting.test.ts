// lib/new-year-greeting.test.ts
import { describe, expect, it } from 'vitest';
import {
  greetingStorageKeyFor,
  isNewYearDay,
  isSheepGreetingTestTime,
  newYearGreetingStorageKey,
  sheepGreetingTestStorageKey,
  shouldShowNewYearGreeting,
} from './new-year-greeting';

function storageWith(values: Record<string, string>) {
  return {
    getItem: (key: string) => values[key] ?? null,
  };
}

describe('isNewYearDay', () => {
  it('現地時間で1月1日だけ true', () => {
    expect(isNewYearDay(new Date(2027, 0, 1, 0, 0))).toBe(true);
    expect(isNewYearDay(new Date(2027, 0, 1, 23, 59))).toBe(true);
    expect(isNewYearDay(new Date(2026, 11, 31, 23, 59))).toBe(false);
    expect(isNewYearDay(new Date(2027, 0, 2, 0, 0))).toBe(false);
  });
});

describe('shouldShowNewYearGreeting', () => {
  const jan1 = new Date(2027, 0, 1, 9, 0);

  it('1月1日で未表示なら出す', () => {
    expect(shouldShowNewYearGreeting(jan1, storageWith({}))).toBe(true);
  });

  it('1月1日でも表示済みフラグがあれば出さない', () => {
    const storage = storageWith({ [newYearGreetingStorageKey(2027)]: 'shown' });
    expect(shouldShowNewYearGreeting(jan1, storage)).toBe(false);
  });

  it('前年のフラグは今年の判定に影響しない', () => {
    const storage = storageWith({ [newYearGreetingStorageKey(2026)]: 'shown' });
    expect(shouldShowNewYearGreeting(jan1, storage)).toBe(true);
  });

  it('1月2日以降は未表示でも出さない', () => {
    expect(shouldShowNewYearGreeting(new Date(2027, 0, 2, 9, 0), storageWith({}))).toBe(false);
    expect(shouldShowNewYearGreeting(new Date(2027, 0, 15, 9, 0), storageWith({}))).toBe(false);
  });

  it('12月31日は出さない', () => {
    expect(shouldShowNewYearGreeting(new Date(2026, 11, 31, 23, 30), storageWith({}))).toBe(false);
  });

  it('storage が無い・読めない場合は出さない（安全側）', () => {
    expect(shouldShowNewYearGreeting(jan1, null)).toBe(false);
    expect(
      shouldShowNewYearGreeting(jan1, {
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe(false);
  });
});

// 一時的テスト表示（2026-12-09 当日限り・要撤去）の検証。
// 本体実装と一緒にこのブロックも消すこと。
describe('一時的テスト表示（2026-12-09 15:30 以降）', () => {
  const before = new Date(2026, 11, 9, 15, 29);
  const start = new Date(2026, 11, 9, 15, 30);
  const evening = new Date(2026, 11, 9, 20, 0);

  it('15:30 より前は出さない', () => {
    expect(isSheepGreetingTestTime(before)).toBe(false);
    expect(shouldShowNewYearGreeting(before, storageWith({}))).toBe(false);
    expect(shouldShowNewYearGreeting(new Date(2026, 11, 9, 0, 0), storageWith({}))).toBe(false);
  });

  it('15:30 以降は出す', () => {
    expect(isSheepGreetingTestTime(start)).toBe(true);
    expect(shouldShowNewYearGreeting(start, storageWith({}))).toBe(true);
    expect(shouldShowNewYearGreeting(evening, storageWith({}))).toBe(true);
  });

  it('テストフラグが立っていても出す（フラグを消費・参照しない＝開くたびに再表示）', () => {
    const storage = storageWith({ [sheepGreetingTestStorageKey()]: 'shown' });
    expect(shouldShowNewYearGreeting(evening, storage)).toBe(true);
    expect(shouldShowNewYearGreeting(evening, null)).toBe(true);
  });

  it('本番の年フラグが立っていてもテスト表示は出す（キーが別）', () => {
    const storage = storageWith({ [newYearGreetingStorageKey(2026)]: 'shown' });
    expect(shouldShowNewYearGreeting(evening, storage)).toBe(true);
  });

  it('保存キーはテスト時間帯だけテスト専用キーになる', () => {
    expect(greetingStorageKeyFor(evening)).toBe(sheepGreetingTestStorageKey());
    expect(greetingStorageKeyFor(before)).toBe(newYearGreetingStorageKey(2026));
    expect(greetingStorageKeyFor(new Date(2027, 0, 1, 9, 0))).toBe(
      newYearGreetingStorageKey(2027),
    );
  });

  it('テスト日の翌日以降は出さない', () => {
    expect(shouldShowNewYearGreeting(new Date(2026, 11, 10, 15, 0), storageWith({}))).toBe(false);
  });

  it('テストフラグが立っていても本物の元日には出す', () => {
    const storage = storageWith({ [sheepGreetingTestStorageKey()]: 'shown' });
    expect(shouldShowNewYearGreeting(new Date(2027, 0, 1, 9, 0), storage)).toBe(true);
  });
});
