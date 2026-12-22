// Derives the rows of the side-by-side comparison. Pure.

import { formatCost, humanize, statusDef, valueToText } from './format.ts';
import { safeHttpUrl } from './markdown.ts';
import { countedScore, isScored, isWeighted, rowWeight, rubricOf } from './scorecard.ts';
import type { Comparison, Dossier, EvalForm, IndexProduct, PromisedScore, Taxonomy } from './types.ts';

export interface CellSource { label: string; url: string | null; quote?: string }

export interface CompareCell {
  text: string;
  /** Evidence state, when the value comes from a dossier or a comparison set. */
  state?: string;
  sources: CellSource[];
  note?: string;
  /** Delivered score, for a cell of a scored comparison set. Absent: unscored. */
  score?: number;
  promised?: PromisedScore;
}

export interface CompareRow {
  key: string;
  group: string;
  label: string;
  cells: Record<string, CompareCell>;
  /** True when the products do not all show the same value. */
  differs: boolean;
  /** Set only for the rows of a scored comparison set. */
  scorecard?: { id?: string; weight?: number; requirement?: string; note?: string; index: number };
}

export interface CompareInput {
  products: IndexProduct[];
  /** Dossier per product id; null or missing when the product has none or it is not loaded. */
  dossiers: Record<string, Dossier | null | undefined>;
  form: EvalForm | null;
  taxonomy: Taxonomy | null;
  comparison?: Comparison | null;
}

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

function differs(cells: CompareCell[]): boolean {
  const first = cells[0];
  if (!first) return false;
  return cells.some(cell => norm(cell.text) !== norm(first.text) || (cell.state ?? '') !== (first.state ?? '') || cell.score !== first.score);
}

function claimSources(dossier: Dossier, claimIds: string[]): CellSource[] {
  const out: CellSource[] = [];
  for (const id of claimIds) {
    const claim = dossier.claims.find(c => c.id === id);
    if (!claim) continue;
    const source = dossier.sources.find(s => s.id === claim.source);
    out.push({ label: source?.title || source?.publisher || claim.id, url: safeHttpUrl(source?.url), quote: claim.quote });
  }
  return out;
}

/** Resolve a comparison-set cell source: "<product>#c-001", a URL, or a note id. */
function resolveSetSource(raw: string | undefined, dossiers: CompareInput['dossiers']): CellSource[] {
  if (!raw) return [];
  const claimRef = /^([a-z0-9-]+)#(c-[0-9]+)$/.exec(raw);
  if (claimRef) {
    const dossier = dossiers[claimRef[1] ?? ''];
    const resolved = dossier ? claimSources(dossier, [claimRef[2] ?? '']) : [];
    return resolved.length > 0 ? resolved : [{ label: raw, url: null }];
  }
  return [{ label: raw, url: safeHttpUrl(raw) }];
}

export function deriveCompareRows(input: CompareInput): CompareRow[] {
  const { products, dossiers, form, taxonomy, comparison } = input;
  const rows: CompareRow[] = [];
  const push = (key: string, group: string, label: string, cellOf: (product: IndexProduct) => CompareCell, scorecard?: CompareRow['scorecard']) => {
    const cells: Record<string, CompareCell> = {};
    for (const product of products) cells[product.id] = cellOf(product);
    rows.push({ key, group, label, cells, differs: differs(products.map(p => cells[p.id] as CompareCell)), ...(scorecard ? { scorecard } : {}) });
  };
  const plain = (text: string): CompareCell => ({ text, sources: [] });

  const facts = 'Product record';
  push('fact:status', facts, 'Status', p => plain(statusDef(taxonomy, p.status).label));
  push('fact:vendor', facts, 'Vendor', p => plain(p.vendor_name ?? p.vendor));
  push('fact:license', facts, 'Licence', p => plain(humanize(p.license_model)));
  push('fact:cost', facts, 'Cost', p => (p.cost ? { text: formatCost(p.cost), sources: [], note: `as of ${p.cost.as_of}` } : plain('')));
  push('fact:platforms', facts, 'Host platforms', p => plain([...p.host_platforms].sort().map(humanize).join(', ')));
  push('fact:versions', facts, 'Host versions', p => plain([...p.host_versions].sort().join(', ')));

  for (const section of form?.sections ?? []) {
    for (const field of section.fields) {
      if (field.comparable !== true) continue;
      push(`field:${field.id}`, section.label, field.label, product => {
        const dossier = dossiers[product.id];
        if (!dossier) return { text: '', state: 'not-researched', sources: [], note: product.dossier ? 'Dossier not loaded' : 'No dossier' };
        const fact = dossier.fields[field.id];
        if (fact) {
          return {
            text: valueToText(fact.value),
            state: fact.state,
            sources: claimSources(dossier, fact.claims ?? []),
            ...(fact.as_of ? { note: `as of ${fact.as_of}` } : {}),
          };
        }
        const assessment = dossier.assessments[field.id];
        if (assessment) {
          return { text: valueToText(assessment.value), sources: claimSources(dossier, assessment.based_on ?? []), note: 'Agent assessment' };
        }
        return { text: '', state: 'not-researched', sources: [] };
      });
    }
  }

  if (comparison) {
    const scored = isScored(comparison);
    comparison.rows.forEach((row, i) => {
      push(`set:${i}`, row.group ?? comparison.title, row.feature, product => {
        const cell = row.cells[product.id];
        if (!cell) return { text: '', state: 'not-researched', sources: [] };
        return {
          text: valueToText(cell.value),
          state: cell.state,
          sources: resolveSetSource(cell.source, dossiers),
          ...(scored && cell.note ? { note: cell.note } : {}),
          ...(scored && cell.score !== undefined ? { score: cell.score } : {}),
          ...(scored && cell.promised ? { promised: cell.promised } : {}),
        };
      }, scored
        ? {
          index: i,
          ...(row.id !== undefined ? { id: row.id } : {}),
          ...(row.weight !== undefined ? { weight: row.weight } : {}),
          ...(row.requirement !== undefined ? { requirement: row.requirement } : {}),
          ...(row.note !== undefined ? { note: row.note } : {}),
        }
        : undefined);
    });
  }
  return rows;
}

export function onlyDifferences(rows: CompareRow[]): CompareRow[] {
  return rows.filter(row => row.differs);
}

/** Subtypes that have at least two products, comparable ones first. */
export function comparableSubtypes(products: IndexProduct[], taxonomy: Taxonomy | null) {
  const counts = new Map<string, number>();
  for (const product of products) {
    for (const id of new Set([product.primary_subtype, ...product.secondary_subtypes])) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const out: { id: string; label: string; typeLabel: string; comparable: boolean; count: number }[] = [];
  for (const type of taxonomy?.types ?? []) {
    for (const subtype of type.subtypes) {
      out.push({ id: subtype.id, label: subtype.label, typeLabel: type.label, comparable: subtype.comparable === true, count: counts.get(subtype.id) ?? 0 });
    }
  }
  return out.sort((a, b) => Number(b.comparable) - Number(a.comparable));
}

// ---------- scorecards ----------

export interface ProductTotal {
  /** Sum of weight x counted score over scored cells. */
  total: number;
  /** Sum of weight x top rubric score over the same scored cells. */
  max: number;
  /** Rows with a counted score. */
  scored: number;
  /** Rows without a score for this product (not researched, or not yet scored). */
  unscored: number;
}

export interface ScoreOptions {
  /** Scenario id; absent: as scored. */
  scenario?: string | null;
  taxonomy?: Pick<Taxonomy, 'scoring'> | null;
}

function scenarioRule(set: Comparison, scenario: string | null | undefined): string | undefined {
  if (!scenario) return undefined;
  const found = set.scenarios?.find(s => s.id === scenario);
  if (!found) throw new Error(`comparison "${set.id}" has no scenario "${scenario}"`);
  return found.rule;
}

/** Per-product totals of a comparison set; same rules as the data repository's scorecard.ts. */
export function scoreTotals(set: Comparison, products: readonly string[] = set.products, options: ScoreOptions = {}): Record<string, ProductTotal> {
  const rule = scenarioRule(set, options.scenario);
  const top = Math.max(...rubricOf(set, options.taxonomy).map(step => step.score));
  const weighted = isWeighted(set);
  const out: Record<string, ProductTotal> = {};
  for (const product of products) {
    const total: ProductTotal = { total: 0, max: 0, scored: 0, unscored: 0 };
    for (const row of set.rows) {
      const weight = rowWeight(row, weighted);
      const score = countedScore(row.cells[product], rule);
      if (score === undefined) {
        total.unscored++;
        continue;
      }
      total.scored++;
      total.total += weight * score;
      total.max += weight * top;
    }
    out[product] = total;
  }
  return out;
}

export interface GapDriver {
  /** Position of the row in the set. */
  index: number;
  id?: string;
  feature: string;
  group?: string;
  weight: number;
  scoreA: number;
  scoreB: number;
  /** weight x (scoreA - scoreB): positive when A is ahead on the row. */
  delta: number;
}

/** The (at most `limit`) rows that contribute most to the gap between two products; rows scored for both only. */
export function gapDrivers(set: Comparison, a: string, b: string, scenario?: string | null, limit = 5): GapDriver[] {
  const rule = scenarioRule(set, scenario);
  const weighted = isWeighted(set);
  const out: GapDriver[] = [];
  set.rows.forEach((row, index) => {
    const scoreA = countedScore(row.cells[a], rule);
    const scoreB = countedScore(row.cells[b], rule);
    if (scoreA === undefined || scoreB === undefined) return;
    const weight = rowWeight(row, weighted);
    const delta = weight * (scoreA - scoreB);
    if (delta === 0) return;
    out.push({
      index, feature: row.feature, weight, scoreA, scoreB, delta,
      ...(row.id !== undefined ? { id: row.id } : {}),
      ...(row.group !== undefined ? { group: row.group } : {}),
    });
  });
  return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || x.index - y.index).slice(0, limit);
}
