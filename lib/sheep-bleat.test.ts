// @vitest-environment jsdom
// lib/sheep-bleat.test.ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BLEAT_RESUME_TIMEOUT_MS,
  SHEEP_BLEAT_SPEC,
  bleatFreqAt,
  bleatGainAt,
  buildBleatSchedule,
  playSheepBleat,
} from './sheep-bleat';

describe('SHEEP_BLEAT_SPEC', () => {
  it('長さは「メェー」1声の範囲（0.7〜1.2秒）', () => {
    expect(SHEEP_BLEAT_SPEC.durationSec).toBeGreaterThanOrEqual(0.7);
    expect(SHEEP_BLEAT_SPEC.durationSec).toBeLessThanOrEqual(1.2);
  });

  it('基本周波数は羊の鳴き声の帯域（400〜600Hz）で下がっていく', () => {
    expect(SHEEP_BLEAT_SPEC.startFreqHz).toBeGreaterThanOrEqual(400);
    expect(SHEEP_BLEAT_SPEC.startFreqHz).toBeLessThanOrEqual(600);
    expect(SHEEP_BLEAT_SPEC.endFreqHz).toBeGreaterThanOrEqual(400);
    expect(SHEEP_BLEAT_SPEC.endFreqHz).toBeLessThan(SHEEP_BLEAT_SPEC.startFreqHz);
  });

  it('ピークゲインは 0〜1 の範囲', () => {
    expect(SHEEP_BLEAT_SPEC.peakGain).toBeGreaterThan(0);
    expect(SHEEP_BLEAT_SPEC.peakGain).toBeLessThanOrEqual(1);
  });
});

describe('bleatGainAt', () => {
  const { durationSec, peakGain } = SHEEP_BLEAT_SPEC;

  it('開始前と終了時は 0', () => {
    expect(bleatGainAt(-0.1)).toBe(0);
    expect(bleatGainAt(0)).toBe(0);
    expect(bleatGainAt(durationSec)).toBe(0);
    expect(bleatGainAt(durationSec + 0.5)).toBe(0);
  });

  it('中間では鳴っていて、常に 0〜peakGain の範囲', () => {
    let max = 0;
    for (let t = 0; t <= durationSec; t += 0.01) {
      const g = bleatGainAt(t);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(peakGain);
      if (g > max) max = g;
    }
    // トレモロで上下しつつも、ピーク付近まで届く
    expect(max).toBeGreaterThan(peakGain * 0.8);
  });

  it('立ち上がり直後はまだ小さい（アタック）', () => {
    expect(bleatGainAt(0.01)).toBeLessThan(peakGain * 0.5);
  });
});

describe('bleatFreqAt', () => {
  const { durationSec, startFreqHz, endFreqHz, vibratoDepthHz } = SHEEP_BLEAT_SPEC;

  it('開始時は開始周波数（ビブラートの位相 0）', () => {
    expect(bleatFreqAt(0)).toBeCloseTo(startFreqHz);
  });

  it('全体を通じて基本周波数の帯域±ビブラート内に収まる', () => {
    for (let t = 0; t <= durationSec; t += 0.01) {
      const f = bleatFreqAt(t);
      expect(f).toBeGreaterThanOrEqual(endFreqHz - vibratoDepthHz - 1);
      expect(f).toBeLessThanOrEqual(startFreqHz + vibratoDepthHz + 1);
    }
  });

  it('終わりの方は始まりより低い（滑らかに下降）', () => {
    expect(bleatFreqAt(durationSec - 0.05)).toBeLessThan(bleatFreqAt(0.05));
  });
});

describe('buildBleatSchedule', () => {
  it('点列は時刻順で、最初と最後のゲインが 0', () => {
    const schedule = buildBleatSchedule();
    expect(schedule.durationSec).toBe(SHEEP_BLEAT_SPEC.durationSec);
    expect(schedule.freqPoints.length).toBeGreaterThan(10);
    expect(schedule.freqPoints.length).toBe(schedule.gainPoints.length);
    for (let i = 1; i < schedule.freqPoints.length; i += 1) {
      expect(schedule.freqPoints[i].timeSec).toBeGreaterThan(
        schedule.freqPoints[i - 1].timeSec,
      );
    }
    expect(schedule.gainPoints[0].gain).toBe(0);
    expect(schedule.gainPoints[schedule.gainPoints.length - 1].gain).toBe(0);
    expect(schedule.freqPoints[0].timeSec).toBe(0);
    expect(schedule.freqPoints[schedule.freqPoints.length - 1].timeSec).toBeCloseTo(
      SHEEP_BLEAT_SPEC.durationSec,
    );
  });
});

describe('playSheepBleat', () => {
  it('WebAudio が無い環境では unavailable（例外を投げない）', async () => {
    await expect(playSheepBleat()).resolves.toBe('unavailable');
  });
});

// ── AudioContext がある環境での再生まわり ────────────────────
// iOS ではユーザー操作の外で呼んだ resume() の Promise が
// 解決も拒否もされないことがある。その再現（hang）と、
// 共有コンテキストの使い回しを検証する。

class FakeAudioParam {
  value = 0;
  setValueCurveAtTime(): void {}
}

class FakeAudioNode {
  type = '';
  frequency = new FakeAudioParam();
  Q = new FakeAudioParam();
  gain = new FakeAudioParam();
  started = false;
  connect(): void {}
  start(): void {
    this.started = true;
  }
  stop(): void {}
}

type FakeResumeBehavior = 'run' | 'stay-suspended' | 'hang';

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static resumeBehavior: FakeResumeBehavior = 'run';

  state: AudioContextState = 'suspended';
  currentTime = 0;
  destination = {};
  oscillators: FakeAudioNode[] = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  resume(): Promise<void> {
    if (FakeAudioContext.resumeBehavior === 'hang') {
      // iOS のハング再現: 解決も拒否もされない
      return new Promise<void>(() => {});
    }
    if (FakeAudioContext.resumeBehavior === 'run') {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createOscillator(): FakeAudioNode {
    const node = new FakeAudioNode();
    this.oscillators.push(node);
    return node;
  }

  createBiquadFilter(): FakeAudioNode {
    return new FakeAudioNode();
  }

  createGain(): FakeAudioNode {
    return new FakeAudioNode();
  }
}

function stubAudioContext(behavior: FakeResumeBehavior) {
  FakeAudioContext.instances = [];
  FakeAudioContext.resumeBehavior = behavior;
  (window as unknown as { AudioContext: unknown }).AudioContext =
    FakeAudioContext;
}

/** 共有コンテキストの状態をリセットして読み直す。 */
async function loadFreshBleat() {
  vi.resetModules();
  return import('./sheep-bleat');
}

describe('playSheepBleat（AudioContext がある環境）', () => {
  afterEach(() => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    vi.useRealTimers();
  });

  it('resume で running になれば played で発振器が開始される', async () => {
    stubAudioContext('run');
    const { playSheepBleat: play } = await loadFreshBleat();
    await expect(play()).resolves.toBe('played');
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].oscillators).toHaveLength(1);
    expect(FakeAudioContext.instances[0].oscillators[0].started).toBe(true);
  });

  it('resume しても suspended のままなら blocked で鳴らさない', async () => {
    stubAudioContext('stay-suspended');
    const { playSheepBleat: play } = await loadFreshBleat();
    await expect(play()).resolves.toBe('blocked');
    expect(FakeAudioContext.instances[0].oscillators).toHaveLength(0);
  });

  it('resume() がハングする環境では上限で見切って blocked を返す', async () => {
    vi.useFakeTimers();
    stubAudioContext('hang');
    const { playSheepBleat: play } = await loadFreshBleat();
    const promise = play();
    await vi.advanceTimersByTimeAsync(BLEAT_RESUME_TIMEOUT_MS + 100);
    await expect(promise).resolves.toBe('blocked');
    expect(FakeAudioContext.instances[0].oscillators).toHaveLength(0);
  });

  it('blocked の後は同じコンテキストを使い回し、タップ相当の再呼び出しで鳴らせる', async () => {
    stubAudioContext('stay-suspended');
    const { playSheepBleat: play } = await loadFreshBleat();
    // 表示時の試行: ブロックされて鳴らせない
    await expect(play()).resolves.toBe('blocked');
    // タップ（ユーザー操作）の中では resume が効くようになった状況
    FakeAudioContext.resumeBehavior = 'run';
    await expect(play()).resolves.toBe('played');
    // コンテキストは作り直されず、同じものが使い回される
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].oscillators).toHaveLength(1);
  });
});
