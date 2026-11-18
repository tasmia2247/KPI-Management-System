import { Decimal } from 'decimal.js';
import { createHash } from 'node:crypto';

/**
 * KPI calculation engine — pure functions, no I/O (SRS §5, FR-8.x).
 *
 * Formula WA-1.0 (weighted achievement, percentage higher-is-better):
 *
 *   scored achievement = verified achievement                       (new task)
 *                      = (verified − baseline) ÷ (100 − baseline) × 100
 *                                                    (carried-forward task)
 *   task score         = weightage × scored achievement ÷ 100
 *   overall score      = Σ task scores, rounded half-up to 1 decimal place
 *
 * Marks are informational and do not enter the formula (OI-1). The baseline
 * is the cumulative achievement already scored in an earlier cycle, so work
 * completed before this cycle is never counted twice (§5.4).
 *
 * Arithmetic is decimal (never binary floating point) and task scores are
 * summed unrounded; only the final figure is rounded (FR-8.7, NFR-13).
 */
export const FORMULA_VERSION = 'WA-1.0';

export interface ScoreInput {
  taskId: string;
  /** Percentage share of the overall score, 0–100. */
  weightage: number;
  /** Latest manager-verified cumulative achievement at the cut-off, 0–100. */
  achievement: number;
  /** Cumulative achievement already scored in a previous cycle, 0–100. */
  baseline?: number;
}

export interface ScoreLine {
  taskId: string;
  scoredAchievement: number;
  weightedScore: number;
}

export interface ScoreResult {
  lines: ScoreLine[];
  overallScore: number;
  totalWeightage: number;
}

const HUNDRED = new Decimal(100);

function assertPercent(value: number, name: string) {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`${name} must be between 0 and 100 (got ${value})`);
  }
}

export function scoredAchievement(achievement: number, baseline = 0): Decimal {
  assertPercent(achievement, 'achievement');
  assertPercent(baseline, 'baseline');
  if (baseline <= 0) return new Decimal(achievement);
  if (baseline >= 100) return new Decimal(0);
  const gained = Decimal.max(new Decimal(achievement).minus(baseline), 0);
  return gained.div(HUNDRED.minus(baseline)).times(HUNDRED);
}

export function calculateScore(inputs: ScoreInput[], decimals = 1): ScoreResult {
  let sum = new Decimal(0);
  let weights = new Decimal(0);
  const lines = inputs.map((input) => {
    assertPercent(input.weightage, 'weightage');
    const scored = scoredAchievement(input.achievement, input.baseline);
    const weighted = new Decimal(input.weightage).times(scored).div(HUNDRED);
    sum = sum.plus(weighted);
    weights = weights.plus(input.weightage);
    return {
      taskId: input.taskId,
      scoredAchievement: scored.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
      weightedScore: weighted.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    };
  });
  return {
    lines,
    overallScore: sum.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toNumber(),
    totalWeightage: weights.toNumber(),
  };
}

/** Simple average of eligible employee scores, 1 decimal place (OI-3). */
export function simpleAverage(scores: number[], decimals = 1): number | null {
  if (!scores.length) return null;
  return scores
    .reduce((sum, s) => sum.plus(s), new Decimal(0))
    .div(scores.length)
    .toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP)
    .toNumber();
}

/** Stable fingerprint of the inputs behind a result (reproducibility). */
export function inputsHash(
  inputs: ScoreInput[],
  formulaVersion: string,
  policyVersion: number,
): string {
  const canonical = [...inputs]
    .sort((a, b) => a.taskId.localeCompare(b.taskId))
    .map((i) => [i.taskId, i.weightage, i.achievement, i.baseline ?? 0]);
  return createHash('sha256')
    .update(JSON.stringify({ formulaVersion, policyVersion, inputs: canonical }))
    .digest('hex');
}
