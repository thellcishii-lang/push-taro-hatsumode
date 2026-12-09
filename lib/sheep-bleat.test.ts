// lib/sheep-bleat.test.ts
import { describe, expect, it } from 'vitest';
import {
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
