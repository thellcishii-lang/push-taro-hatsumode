// lib/sheep-bleat.ts
// 羊の鳴き声（WebAudio で合成する「メェー」）。外部アセット・新規依存なし。
//
// 元日の羊の挨拶（components/NewYearSheepGreeting.tsx）で鳴らす音。
// 表示された瞬間にも、タップされたときにも、この合成の鳴き声を
// 鳴らす（実録音源 lib/sheep-baa.ts はおみくじ側だけが使う）。
// AudioContext はモジュール内で1つだけ共有し、表示時の試行で
// 作ったものをタップ時にも使い回す。ブラウザの自動再生ポリシーで
// ブロックされた場合は 'blocked' を返し、呼び出し側がタップ
// （ユーザー操作）の中で呼び直して鳴らす。
//
// パラメータとスケジューリング（純粋関数）と再生処理を分けてあり、
// 純粋部分は単体テストで検証する。

/** 鳴き声の合成パラメータ。 */
export interface BleatSpec {
  /** 全体の長さ（秒）。 */
  durationSec: number;
  /** 開始時の基本周波数（Hz）。 */
  startFreqHz: number;
  /** 終了時の基本周波数（Hz）。 */
  endFreqHz: number;
  /** ビブラートの速さ（Hz）。 */
  vibratoRateHz: number;
  /** ビブラートの深さ（Hz）。 */
  vibratoDepthHz: number;
  /** トレモロ（声の震え）の速さ（Hz）。 */
  tremoloRateHz: number;
  /** 最大ゲイン（0〜1）。 */
  peakGain: number;
  /** 立ち上がりの長さ（秒）。 */
  attackSec: number;
  /** 消え際の長さ（秒）。 */
  releaseSec: number;
}

/** 羊の「メェー」の合成パラメータ（約0.95秒）。 */
export const SHEEP_BLEAT_SPEC: BleatSpec = {
  durationSec: 0.95,
  startFreqHz: 560,
  endFreqHz: 430,
  vibratoRateHz: 22,
  vibratoDepthHz: 14,
  tremoloRateHz: 11,
  peakGain: 0.35,
  attackSec: 0.06,
  releaseSec: 0.25,
};

/** 時刻 t（秒）におけるゲイン（0〜peakGain）。範囲外は 0。 */
export function bleatGainAt(tSec: number, spec: BleatSpec = SHEEP_BLEAT_SPEC): number {
  if (tSec <= 0 || tSec >= spec.durationSec) return 0;
  const attack = Math.min(1, tSec / spec.attackSec);
  const releaseStart = spec.durationSec - spec.releaseSec;
  const release =
    tSec > releaseStart
      ? Math.max(0, (spec.durationSec - tSec) / spec.releaseSec)
      : 1;
  // 声の震え（トレモロ）。立ち上がりでは弱めにして自然に聞かせる。
  const tremolo =
    0.78 + 0.22 * Math.sin(2 * Math.PI * spec.tremoloRateHz * tSec - Math.PI / 2);
  return spec.peakGain * attack * release * tremolo;
}

/** 時刻 t（秒）における周波数（Hz）。高い方から低い方へ滑らかに下がる。 */
export function bleatFreqAt(tSec: number, spec: BleatSpec = SHEEP_BLEAT_SPEC): number {
  const clamped = Math.min(Math.max(tSec, 0), spec.durationSec);
  const glide =
    spec.startFreqHz +
    (spec.endFreqHz - spec.startFreqHz) * (clamped / spec.durationSec);
  const vibrato =
    spec.vibratoDepthHz * Math.sin(2 * Math.PI * spec.vibratoRateHz * clamped);
  return glide + vibrato;
}

/** 再生用にサンプリングした周波数・ゲインの点列。 */
export interface BleatSchedule {
  durationSec: number;
  freqPoints: { timeSec: number; freqHz: number }[];
  gainPoints: { timeSec: number; gain: number }[];
}

/** パラメータから点列を作る（純粋関数）。 */
export function buildBleatSchedule(
  spec: BleatSpec = SHEEP_BLEAT_SPEC,
  stepSec = 0.02,
): BleatSchedule {
  const freqPoints: BleatSchedule['freqPoints'] = [];
  const gainPoints: BleatSchedule['gainPoints'] = [];
  const steps = Math.max(1, Math.round(spec.durationSec / stepSec));
  for (let i = 0; i <= steps; i += 1) {
    const t = Math.min(spec.durationSec, i * stepSec);
    freqPoints.push({ timeSec: t, freqHz: bleatFreqAt(t, spec) });
    gainPoints.push({ timeSec: t, gain: bleatGainAt(t, spec) });
  }
  return { durationSec: spec.durationSec, freqPoints, gainPoints };
}

export type BleatPlayResult = 'played' | 'blocked' | 'unavailable';

function getAudioContextCtor(): typeof AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    return w.AudioContext ?? w.webkitAudioContext ?? null;
  } catch {
    return null;
  }
}

/**
 * resume() を待つ上限（ミリ秒）。iOS ではユーザー操作の外で呼んだ
 * resume() の Promise が解決も拒否もされないことがある。無制限に
 * 待つと 'blocked' が永遠に届かず、呼び出し側がタップで鳴らし直す
 * ための印（pending）も立たないので、この上限で見切る。
 */
export const BLEAT_RESUME_TIMEOUT_MS = 250;

// 共有 AudioContext（モジュール内で1つだけ）。表示時の試行で作った
// ものをタップ時にも使い回す。タップ（ユーザー操作）の中で
// resume() を呼んで running にしてから鳴らすのが、iOS で確実に
// 効く形。
let sharedAudioContext: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new Ctor();
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

/**
 * ctx を running にする。resume() の呼び出し自体はこの関数が
 * 呼ばれた同期処理の中で行われる（ユーザー操作の中で呼ぶこと）。
 * resume() がハングした場合は上限で見切って false を返す。
 */
async function resumeAudioContext(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'running') return true;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => {
        setTimeout(resolve, BLEAT_RESUME_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  }
  // resume() で状態が変わるため、型を広げて取り直す
  return (ctx.state as AudioContextState) === 'running';
}

/** 鳴き声を ctx 上にスケジュールする（ctx は running 前提）。 */
function scheduleBleat(ctx: AudioContext): void {
  const spec = SHEEP_BLEAT_SPEC;
  const schedule = buildBleatSchedule(spec);
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1100;
  filter.Q.value = 0.7;
  const gainNode = ctx.createGain();
  const startAt = ctx.currentTime + 0.02;
  osc.frequency.setValueCurveAtTime(
    new Float32Array(schedule.freqPoints.map((p) => p.freqHz)),
    startAt,
    spec.durationSec,
  );
  gainNode.gain.setValueCurveAtTime(
    new Float32Array(schedule.gainPoints.map((p) => p.gain)),
    startAt,
    spec.durationSec,
  );
  osc.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + spec.durationSec + 0.05);
  // 鳴り終わったら共有コンテキストを閉じて手放す
  setTimeout(() => {
    if (sharedAudioContext === ctx) sharedAudioContext = null;
    void ctx.close().catch(() => {});
  }, (spec.durationSec + 0.4) * 1000);
}

/**
 * 羊の鳴き声を鳴らす。
 * - 'played': 再生を開始した
 * - 'blocked': 自動再生ポリシーで止められた（ユーザー操作の中で呼び直す）
 * - 'unavailable': WebAudio が使えない・失敗した（呼び出し側は無視してよい）
 *
 * 共有 AudioContext を使い回す。タップなどのユーザー操作の中で
 * 呼ぶと、コンテキストの生成と resume() の呼び出しが操作の
 * 同期処理の中で行われ、iOS でも running にして鳴らせる。
 * 'blocked' のときはコンテキストを閉じずに残し、次のタップで
 * 同じものを resume し直す。
 */
export async function playSheepBleat(): Promise<BleatPlayResult> {
  const ctx = getSharedAudioContext();
  if (!ctx) return 'unavailable';
  try {
    const running = await resumeAudioContext(ctx);
    if (!running) return 'blocked';
    scheduleBleat(ctx);
    return 'played';
  } catch {
    return 'unavailable';
  }
}
