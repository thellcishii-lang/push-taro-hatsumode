// lib/sheep-bleat.ts
// 羊の鳴き声（WebAudio で合成する「メェー」）。外部アセット・新規依存なし。
//
// 元日の羊の挨拶（components/NewYearSheepGreeting.tsx）が表示された
// 瞬間に鳴らすための音。タップ時に鳴る実録音源（lib/sheep-baa.ts）と
// は別で、こちらはユーザー操作なしでも鳴らせるよう合成で作る。
// ブラウザの自動再生ポリシーでブロックされた場合は 'blocked' を返し、
// 呼び出し側が最初のタップで鳴らし直す。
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
 * 羊の鳴き声を鳴らす。
 * - 'played': 再生を開始した
 * - 'blocked': 自動再生ポリシーで止められた（ユーザー操作の中で呼び直す）
 * - 'unavailable': WebAudio が使えない・失敗した（呼び出し側は無視してよい）
 */
export async function playSheepBleat(): Promise<BleatPlayResult> {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return 'unavailable';
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctor();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') {
      try {
        await ctx.close();
      } catch {
        // 閉じられなくても結果には影響しない
      }
      return 'blocked';
    }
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
    const contextToClose = ctx;
    window.setTimeout(() => {
      void contextToClose.close().catch(() => {});
    }, (spec.durationSec + 0.4) * 1000);
    return 'played';
  } catch {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // 閉じられなくても結果には影響しない
      }
    }
    return 'unavailable';
  }
}
