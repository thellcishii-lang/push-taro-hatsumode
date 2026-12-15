// lib/new-year-greeting.test.ts
import { describe, expect, it } from 'vitest';
import {
  isNewYearDay,
  markNewYearGreetingShown,
  newYearGreetingStorageKey,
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

  it('12月31日は出さない（開いたまま年を越したら再判定で出す）', () => {
    expect(shouldShowNewYearGreeting(new Date(2026, 11, 31, 23, 59), storageWith({}))).toBe(false);
    // 年を越した瞬間の再判定では出す
    expect(shouldShowNewYearGreeting(new Date(2027, 0, 1, 0, 0), storageWith({}))).toBe(true);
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

describe('markNewYearGreetingShown', () => {
  const jan1 = new Date(2027, 0, 1, 9, 0);

  it('その年のキーに shown を書く', () => {
    const written: Record<string, string> = {};
    const ok = markNewYearGreetingShown(jan1, {
      setItem: (key, value) => {
        written[key] = value;
      },
    });
    expect(ok).toBe(true);
    expect(written).toEqual({ [newYearGreetingStorageKey(2027)]: 'shown' });
  });

  it('表示した瞬間に立てれば、タップせず閉じても次は出ない', () => {
    const values: Record<string, string> = {};
    const storage = {
      getItem: (key: string) => values[key] ?? null,
      setItem: (key: string, value: string) => {
        values[key] = value;
      },
    };
    expect(shouldShowNewYearGreeting(jan1, storage)).toBe(true);
    markNewYearGreetingShown(jan1, storage);
    expect(shouldShowNewYearGreeting(jan1, storage)).toBe(false);
  });

  it('storage が無い・書けない場合は false（例外を投げない）', () => {
    expect(markNewYearGreetingShown(jan1, null)).toBe(false);
    expect(
      markNewYearGreetingShown(jan1, {
        setItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe(false);
  });
});
