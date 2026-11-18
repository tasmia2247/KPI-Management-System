import {
  calculateScore,
  inputsHash,
  scoredAchievement,
  simpleAverage,
} from './engine.js';

describe('KPI calculation engine (formula WA-1.0)', () => {
  it('AC-1: the four-task SRS example returns 86.0', () => {
    const result = calculateScore([
      { taskId: 'network-monitoring', weightage: 30, achievement: 90 },
      { taskId: 'server-maintenance', weightage: 25, achievement: 80 },
      { taskId: 'it-support', weightage: 25, achievement: 100 },
      { taskId: 'software-development', weightage: 20, achievement: 70 },
    ]);
    expect(result.lines.map((l) => l.weightedScore)).toEqual([27, 20, 25, 14]);
    expect(result.overallScore).toBe(86.0);
    expect(result.totalWeightage).toBe(100);
  });

  it('uses decimal arithmetic (no binary floating-point drift)', () => {
    // 0.1 + 0.2 style inputs that drift with IEEE doubles.
    const result = calculateScore([
      { taskId: 'a', weightage: 33.33, achievement: 33.33 },
      { taskId: 'b', weightage: 33.33, achievement: 66.67 },
      { taskId: 'c', weightage: 33.34, achievement: 100 },
    ]);
    // 11.108889 + 22.221111 + 33.34 = 66.67
    expect(result.overallScore).toBe(66.7);
  });

  it('rounds half-up to one decimal place only at the end', () => {
    // Each task contributes 28.35 → sum 85.05 → 85.1 (half-up), not 85.0.
    const result = calculateScore([
      { taskId: 'a', weightage: 31.5, achievement: 90 },
      { taskId: 'b', weightage: 31.5, achievement: 90 },
      { taskId: 'c', weightage: 31.5, achievement: 90 },
    ]);
    expect(result.overallScore).toBe(85.1);
  });

  it('NFR-13: identical inputs always reproduce the same score and hash', () => {
    const inputs = [
      { taskId: 'x', weightage: 60, achievement: 72.5 },
      { taskId: 'y', weightage: 40, achievement: 88 },
    ];
    const first = calculateScore(inputs);
    const second = calculateScore([...inputs].reverse());
    expect(second.overallScore).toBe(first.overallScore);
    expect(inputsHash(inputs, 'WA-1.0', 1)).toBe(
      inputsHash([...inputs].reverse(), 'WA-1.0', 1),
    );
    expect(inputsHash(inputs, 'WA-1.0', 1)).not.toBe(inputsHash(inputs, 'WA-1.0', 2));
  });

  describe('cross-cycle tasks (AC-12): no double counting', () => {
    it('scores only the progress made beyond the carried-forward baseline', () => {
      // 60% was scored last cycle; reaching 80% covers half the remainder.
      expect(scoredAchievement(80, 60).toNumber()).toBe(50);
      expect(scoredAchievement(100, 60).toNumber()).toBe(100);
    });

    it('scores zero when no progress was made beyond the baseline', () => {
      expect(scoredAchievement(60, 60).toNumber()).toBe(0);
      expect(scoredAchievement(40, 60).toNumber()).toBe(0);
    });

    it('applies the baseline inside the weighted total', () => {
      const result = calculateScore([
        { taskId: 'carried', weightage: 40, achievement: 80, baseline: 60 },
        { taskId: 'new', weightage: 60, achievement: 90 },
      ]);
      expect(result.overallScore).toBe(74.0); // 40×50% + 60×90%
    });
  });

  it('rejects out-of-range percentages instead of scoring them', () => {
    expect(() => calculateScore([{ taskId: 'a', weightage: 100, achievement: 101 }])).toThrow(RangeError);
    expect(() => calculateScore([{ taskId: 'a', weightage: -1, achievement: 50 }])).toThrow(RangeError);
  });

  it('OI-3: department score is the simple average of eligible scores', () => {
    expect(simpleAverage([86, 74.5, 91.2])).toBe(83.9);
    expect(simpleAverage([])).toBeNull();
  });
});
