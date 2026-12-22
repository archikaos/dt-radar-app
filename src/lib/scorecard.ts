// Weighted scoring for comparison sets, replicated from the data repository
// (scripts/lib/scorecard.ts). Totals are always computed, never stored.
//
// A row's weighted score for a product is weight x score. A row without a weight counts with weight 1
// only when no row of the set has a weight (an unweighted scorecard). A cell without a score is
// "unscored": it adds nothing to the total and nothing to the maximum, so a product that was not
// researched is never shown as scoring zero.

import type { Comparison, ComparisonCell, RubricStep, Taxonomy } from './types.ts';

export const DEFAULT_RUBRIC: readonly RubricStep[] = [
  { score: 0, label: 'No capability' },
  { score: 1, label: 'Limited capability' },
  { score: 2, label: 'Acceptable capability' },
  { score: 3, label: 'Excellent capability' },
];

/** The set's own rubric, else the taxonomy default, else DEFAULT_RUBRIC. */
export function rubricOf(comparison: Pick<Comparison, 'rubric'>, taxonomy?: Pick<Taxonomy, 'scoring'> | null): readonly RubricStep[] {
  return comparison.rubric ?? taxonomy?.scoring?.rubric ?? DEFAULT_RUBRIC;
}

/** True when any row has a weight or any cell a score. */
export function isScored(comparison: Pick<Comparison, 'rows'>): boolean {
  return comparison.rows.some(row => row.weight !== undefined || Object.values(row.cells).some(cell => cell.score !== undefined));
}

/** True when at least one row carries a weight; every row then needs one. */
export function isWeighted(comparison: Pick<Comparison, 'rows'>): boolean {
  return comparison.rows.some(row => row.weight !== undefined);
}

/** Weight a row counts with: its weight in a weighted set (missing: 0), 1 in an unweighted set. */
export function rowWeight(row: { weight?: number }, weighted: boolean): number {
  return weighted ? row.weight ?? 0 : 1;
}

/** Score that counts for a cell under a scenario rule (undefined: unscored). */
export function countedScore(cell: ComparisonCell | undefined, rule?: string): number | undefined {
  if (!cell || cell.score === undefined) return undefined;
  if (rule === 'promised' && cell.promised) return cell.promised.score;
  return cell.score;
}

/** Label of a score on a rubric, or null when the score is not on it. */
export function rubricLabel(rubric: readonly RubricStep[], score: number): string | null {
  return rubric.find(step => step.score === score)?.label ?? null;
}
