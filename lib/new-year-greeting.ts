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
// 2026-12-09（端末の現地時間）の 15:30 以降だけ、15:30 を元日の
// 0:00 とみなして挨拶を出す。テスト時間帯は表示済みフラグを消費も
// 参照もしない（開くたびに何度でも出る）ので、主催者の端末で一度
// 見た後でも再確認できる。本物の元日の表示（年キー）には一切
// 触れない。確認が終わったらこのブロックと判定・コンポーネント側の
// テスト分岐を一緒に消すこと。
// ────────────────────────────────────────────────────────────────

/** テスト表示専用の表示済みフラグ保存キー（本番の年キーとは別）。 */
export function sheepGreetingTestStorageKey(): string {
  return 'hatsumode-new-year-greeting:test-2026-12-09';
}

/** テスト表示の時間帯かどうか（2026-12-09 の現地時間 15:30 以降）。 */
export function isSheepGreetingTestTime(now: Date): boolean {
  if (now.getFullYear() !== 2026 || now.getMonth() !== 11 || now.getDate() !== 9) {
    return false;
  }
  return now.getHours() * 60 + now.getMinutes() >= 15 * 60 + 30;
}

/**
 * いま表示した場合に保存すべき表示済みフラグのキー。
 * テスト時間帯はテスト専用キー、それ以外はその年の年キー。
 * （テスト時間帯はコンポーネント側も保存しないので、実際には
 * テスト時間帯にこのキーが書かれることはない。対応表として残す。）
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
 * 一時的テスト表示（2026-12-09 15:30 以降・要撤去）の時間帯は、
 * 表示済みフラグを参照せず常に true（開くたびに出る。再確認用。
 * 元日判定には影響しない）。
 */
export function shouldShowNewYearGreeting(
  now: Date,
  storage: GreetingStorage | null,
): boolean {
  if (isSheepGreetingTestTime(now)) return true;
  if (!storage) return false;
  try {
    if (!isNewYearDay(now)) return false;
    return storage.getItem(newYearGreetingStorageKey(now.getFullYear())) !== 'shown';
  } catch {
    return false;
  }
}
