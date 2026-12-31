// lib/new-year-greeting.ts
// 元日の羊の挨拶オーバーレイの表示判定（純粋関数・クライアントから使う）。
//
// 仕様（2026-11-18 決定、2026-12-16 補強）:
// - 表示は1月1日（端末の現地時間）のみ。その日の初回表示でだけ出す。
// - 1月2日以降に初めて開いた端末には出さない。
// - 表示済みフラグは端末側（localStorage）にだけ持つ。サーバー側の
//   日次リセットに巻き込まれないための意図的な分離。
// - フラグは「表示した瞬間」に立てる（タップ待ちにしない）。タップ
//   せず閉じても、その年はもう出ない。
// - 画面を開いたまま年を越した端末でも出るよう、呼び出し側は
//   shouldShowNewYearGreeting を定期的に再判定する（本ファイルは
//   判定だけを持ち、再判定の間隔は呼び出し側の責務）。

/** 表示済みフラグの保存キー（年ごとに分ける）。 */
export function newYearGreetingStorageKey(year: number): string {
  // v2: 2027-01-01、合成の鳴き声が実機で鳴らなかったため実録音源へ
  // 直した。その日のうちに直しが届いた端末では、鳴らなかった挨拶を
  // もう一度だけ出して鳴らせるよう、表示済みフラグのキーを分けた。
  return `hatsumode-new-year-greeting:${year}:v2`;
}

/** 端末の現地時間で1月1日かどうか。 */
export function isNewYearDay(now: Date): boolean {
  return now.getMonth() === 0 && now.getDate() === 1;
}

export interface GreetingStorage {
  getItem(key: string): string | null;
}

export interface GreetingStorageWriter {
  setItem(key: string, value: string): void;
}

/**
 * 羊の挨拶を出すべきかどうか。
 * 1月1日であり、その年のフラグが端末に立っていない場合だけ true。
 * storage が読めない環境では安全側に倒して false（挨拶なしで通常画面へ）。
 */
export function shouldShowNewYearGreeting(
  now: Date,
  storage: GreetingStorage | null,
): boolean {
  if (!storage) return false;
  try {
    if (!isNewYearDay(now)) return false;
    return storage.getItem(newYearGreetingStorageKey(now.getFullYear())) !== 'shown';
  } catch {
    return false;
  }
}

/**
 * 表示済みフラグを立てる。挨拶を表示した瞬間に呼ぶ（タップを待たない）。
 * 保存できたら true。storage が無い・書けない場合は false（挨拶自体は
 * 進めてよい。その起動内では呼び出し側の状態で二重表示を防ぐ）。
 */
export function markNewYearGreetingShown(
  now: Date,
  storage: GreetingStorageWriter | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(newYearGreetingStorageKey(now.getFullYear()), 'shown');
    return true;
  } catch {
    return false;
  }
}
