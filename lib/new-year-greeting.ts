// lib/new-year-greeting.ts
// 元日の羊の挨拶オーバーレイの表示判定（純粋関数・クライアントから使う）。
//
// 仕様（2026-11-18 決定）:
// - 表示は1月1日（端末の現地時間）のみ。その日の初回起動でだけ出す。
// - 1月2日以降に初めて開いた端末には出さない。
// - 表示済みフラグは端末側（localStorage）にだけ持つ。サーバー側の
//   日次リセットに巻き込まれないための意図的な分離。

/** 表示済みフラグの保存キー（年ごとに分ける）。 */
export function newYearGreetingStorageKey(year: number): string {
  return `hatsumode-new-year-greeting:${year}`;
}

// ────────────────────────────────────────────────────────────────
// 【一時的テスト表示・2026-12-09 当日限り・要撤去】
// 主催者が羊の挨拶のインライン配置を実イベント画面で確認するため、
// 2026-12-09（端末の現地時間）の 14:45 以降だけ、14:45 を元日の
// 0:00 とみなして挨拶を出す。表示済みフラグは本番（年キー）とは
// 別のテスト専用キーに保存するので、今日タップしても本物の元日の
// 表示は消費されない。確認が終わったらこのブロックと判定側の
// テスト分岐を一緒に消すこと。
// ────────────────────────────────────────────────────────────────

/** テスト表示専用の表示済みフラグ保存キー（本番の年キーとは別）。 */
export function sheepGreetingTestStorageKey(): string {
  return 'hatsumode-new-year-greeting:test-2026-12-09';
}

/** テスト表示の時間帯かどうか（2026-12-09 の現地時間 14:45 以降）。 */
export function isSheepGreetingTestTime(now: Date): boolean {
  if (now.getFullYear() !== 2026 || now.getMonth() !== 11 || now.getDate() !== 9) {
    return false;
  }
  return now.getHours() * 60 + now.getMinutes() >= 14 * 60 + 45;
}

/**
 * いま表示した場合に保存すべき表示済みフラグのキー。
 * テスト時間帯はテスト専用キー、それ以外はその年の年キー。
 */
export function greetingStorageKeyFor(now: Date): string {
  return isSheepGreetingTestTime(now)
    ? sheepGreetingTestStorageKey()
    : newYearGreetingStorageKey(now.getFullYear());
}

/** 端末の現地時間で1月1日かどうか。 */
export function isNewYearDay(now: Date): boolean {
  return now.getMonth() === 0 && now.getDate() === 1;
}

export interface GreetingStorage {
  getItem(key: string): string | null;
}

/**
 * 羊の挨拶を出すべきかどうか。
 * 1月1日であり、その年のフラグが端末に立っていない場合だけ true。
 * storage が読めない環境では安全側に倒して false（挨拶なしで通常画面へ）。
 * 一時的テスト表示（2026-12-09 14:45 以降・要撤去）の時間帯は、
 * テスト専用フラグが立っていない場合に true（元日判定には影響しない）。
 */
export function shouldShowNewYearGreeting(
  now: Date,
  storage: GreetingStorage | null,
): boolean {
  if (!storage) return false;
  try {
    if (isSheepGreetingTestTime(now)) {
      return storage.getItem(sheepGreetingTestStorageKey()) !== 'shown';
    }
    if (!isNewYearDay(now)) return false;
    return storage.getItem(newYearGreetingStorageKey(now.getFullYear())) !== 'shown';
  } catch {
    return false;
  }
}
