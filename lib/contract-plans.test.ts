import { describe, expect, it } from 'vitest';
import {
  CONTRACT_PLAN_LEVELS,
  contractPlanLevelForCap,
} from './contract-plans';

describe('CONTRACT_PLAN_LEVELS', () => {
  it('料金段階は5つ（50k/100k/200k/500k/無制限）', () => {
    expect(CONTRACT_PLAN_LEVELS).toHaveLength(5);
    expect(CONTRACT_PLAN_LEVELS.map((l) => l.subscriberCap)).toEqual([
      50_000, 100_000, 200_000, 500_000, null,
    ]);
    expect(CONTRACT_PLAN_LEVELS.map((l) => l.priceJpy)).toEqual([
      39_800, 59_800, 78_000, 138_000, 168_000,
    ]);
  });
});

describe('contractPlanLevelForCap', () => {
  it('枠の値から段階を引ける', () => {
    expect(contractPlanLevelForCap(50_000)?.priceJpy).toBe(39_800);
    expect(contractPlanLevelForCap(100_000)?.priceJpy).toBe(59_800);
    expect(contractPlanLevelForCap(200_000)?.priceJpy).toBe(78_000);
    expect(contractPlanLevelForCap(500_000)?.priceJpy).toBe(138_000);
  });

  it('null は無制限の段階', () => {
    expect(contractPlanLevelForCap(null)?.priceJpy).toBe(168_000);
  });

  it('どの段階にも合わない値は null', () => {
    expect(contractPlanLevelForCap(75_000)).toBeNull();
    expect(contractPlanLevelForCap(0)).toBeNull();
  });
});
