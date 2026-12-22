// Scorecards: totals, gap drivers, client-side validation, saving a set and
// accepting proposed cells. All data is synthetic (fixtures/demo.ts).
import { describe, expect, it } from 'vitest';
import { demoDossiers, demoIndex, demoPendingBranch, demoPendingDossier, demoScorecard, demoTaxonomy } from '../fixtures/demo.ts';
import { ConflictError, ValidationError } from '../src/lib/client.ts';
import type { CommitInput, RepoClient } from '../src/lib/client.ts';
import { deriveCompareRows, gapDrivers, scoreTotals } from '../src/lib/compare.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { filterProducts, DEFAULT_FILTERS, parseFilters, serializeFilters } from '../src/lib/filters.ts';
import { applyOverlay } from '../src/lib/overlay.ts';
import {
  acceptEvaluation, applyBasics, cleanComparison, mergeProposedCells, proposedCellRows, saveComparison, toProductRecord,
} from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';
import { DEFAULT_RUBRIC, rubricOf } from '../src/lib/scorecard.ts';
import type { Comparison, Product } from '../src/lib/types.ts';
import { comparisonWarnings, validateComparison, validateProduct } from '../src/lib/validators.ts';
import { parseCellValue } from '../src/screens/EditComparison.tsx';

const context: WriteContext = {
  taxonomy: demoTaxonomy,
  productIds: new Set(demoIndex.products.map(p => p.id)),
  vendorIds: new Set(demoIndex.vendors.map(v => v.id)),
};
const clone = <T>(value: T): T => structuredClone(value);
const A = 'acme-sheets';
const G = 'globex-grid';
const I = 'initech-tabulate';

function recording(): { client: RepoClient; commits: CommitInput[] } {
  const client = new DemoClient();
  const commits: CommitInput[] = [];
  const original = client.commitFiles.bind(client);
  client.commitFiles = async input => { commits.push(input); return original(input); };
  return { client, commits };
}

describe('score totals (hand-computed from the demo scorecard)', () => {
  // Weights 5,4,3,5,2,1,0 -> top score 3 x 20 = 60 for a fully scored column.
  it('weights scores and leaves the unscored column out of total and max', () => {
    const totals = scoreTotals(demoScorecard, demoScorecard.products, { taxonomy: demoTaxonomy });
    expect(totals[A]).toEqual({ total: 47, max: 60, scored: 7, unscored: 0 });
    expect(totals[G]).toEqual({ total: 33, max: 60, scored: 7, unscored: 0 });
    // Not researched, and one observed but unscored cell: never counted as zero.
    expect(totals[I]).toEqual({ total: 0, max: 0, scored: 0, unscored: 7 });
  });

  it('counts the promised score under the promised scenario only', () => {
    const totals = scoreTotals(demoScorecard, [A, G], { scenario: 'with-promises', taxonomy: demoTaxonomy });
    expect(totals[G]).toEqual({ total: 43, max: 60, scored: 7, unscored: 0 });
    expect(totals[A]?.total).toBe(47);
    expect(Object.keys(totals)).toEqual([A, G]);
    expect(() => scoreTotals(demoScorecard, [A], { scenario: 'nope' })).toThrow(/no scenario/);
  });

  it('counts weight 1 in an unweighted set and uses the set rubric for the maximum', () => {
    const set: Comparison = {
      id: 'u', title: 'U', subtype: 'sheet-editor', status: 'active', products: [A, G],
      rows: [
        { feature: 'R1', cells: { [A]: { value: null, state: 'verified', score: 2 }, [G]: { value: null, state: 'verified', score: 1 } } },
        { feature: 'R2', cells: { [A]: { value: null, state: 'verified', score: 3 }, [G]: { value: null, state: 'not-researched' } } },
        { feature: 'R3', cells: { [A]: { value: null, state: 'verified', score: 0 } } },
      ],
    };
    expect(scoreTotals(set)).toEqual({ [A]: { total: 5, max: 9, scored: 3, unscored: 0 }, [G]: { total: 1, max: 3, scored: 1, unscored: 2 } });
    const fivePoint = { ...set, rubric: [0, 1, 2, 3, 4, 5].map(score => ({ score, label: `s${score}` })) };
    expect(scoreTotals(fivePoint)[A]?.max).toBe(15);
  });

  it('falls back from the set rubric to the taxonomy to the default', () => {
    expect(rubricOf({}, null)).toBe(DEFAULT_RUBRIC);
    expect(rubricOf({}, demoTaxonomy)).toBe(demoTaxonomy.scoring?.rubric);
    const own = [{ score: 0, label: 'x' }, { score: 1, label: 'y' }];
    expect(rubricOf({ rubric: own }, demoTaxonomy)).toBe(own);
  });
});

describe('gap drivers', () => {
  it('ranks rows by |weight x (a - b)|, ties in row order, zero rows dropped', () => {
    const drivers = gapDrivers(demoScorecard, A, G);
    expect(drivers.map(d => [d.id, d.delta])).toEqual([['S1', 10], ['S3', -6], ['S5', 6], ['S4', 5], ['S6', -1]]);
    expect(drivers[0]).toMatchObject({ feature: 'Pivot tables', weight: 5, scoreA: 3, scoreB: 1, group: 'Tables' });
  });

  it('follows the scenario and ignores rows not scored for both', () => {
    expect(gapDrivers(demoScorecard, A, G, 'with-promises').map(d => d.id)).toEqual(['S3', 'S5', 'S4', 'S6']);
    expect(gapDrivers(demoScorecard, A, I)).toEqual([]);
    expect(gapDrivers(demoScorecard, A, G, null, 2)).toHaveLength(2);
  });
});

describe('scorecard rows in the comparison', () => {
  const products = [A, G, I].map(id => demoIndex.products.find(p => p.id === id)).filter(p => p !== undefined);
  const rows = deriveCompareRows({ products, dossiers: demoDossiers, form: null, taxonomy: demoTaxonomy, comparison: demoScorecard });
  const set = rows.filter(r => r.scorecard);

  it('carries row id, weight, requirement, note and per-cell score and promise', () => {
    expect(set).toHaveLength(7);
    expect(set[0]?.scorecard).toEqual({ index: 0, id: 'S1', weight: 5, requirement: 'current', note: 'Used in every monthly report.' });
    expect(set[0]?.cells[G]).toMatchObject({ score: 1, note: 'Grouping only; no pivots.', promised: { score: 3, basis: 'roadmap' } });
    expect(set[0]?.cells[I]).toMatchObject({ state: 'not-researched' });
    expect(set[0]?.cells[I]?.score).toBeUndefined();
    expect(set[1]?.cells[I]?.score).toBeUndefined();
  });

  it('treats a score difference as a difference', () => {
    const two = deriveCompareRows({ products: products.slice(0, 2), dossiers: {}, form: null, taxonomy: demoTaxonomy, comparison: demoScorecard });
    const byId = (id: string) => two.find(r => r.scorecard?.id === id);
    expect(byId('S2')?.differs).toBe(true); // same score, different text
    expect(byId('S7')?.differs).toBe(false);
  });

  it('leaves the rows of an unscored set without scorecard data', () => {
    const plain = deriveCompareRows({ products, dossiers: {}, form: null, taxonomy: demoTaxonomy, comparison: demoIndex.comparisons[0] ?? null });
    expect(plain.some(r => r.scorecard)).toBe(false);
  });
});

describe('comparison validation (mirrors the data repository)', () => {
  const problems = (change: (set: Comparison) => void) => {
    const set = clone(demoScorecard);
    change(set);
    return validateComparison(set, { taxonomy: demoTaxonomy, productIds: context.productIds });
  };

  it('accepts the demo sets', () => {
    for (const set of demoIndex.comparisons) expect(validateComparison(set, { taxonomy: demoTaxonomy, productIds: context.productIds })).toEqual([]);
  });

  it('rejects scores off the rubric and on not-researched cells', () => {
    expect(problems(s => { (s.rows[0] as Comparison['rows'][number]).cells[A] = { value: 1, state: 'verified', score: 4 }; }).join()).toMatch(/not on the rubric/);
    expect(problems(s => { (s.rows[0] as Comparison['rows'][number]).cells[I] = { value: null, state: 'not-researched', score: 1 }; }).join()).toMatch(/not-researched/);
  });

  it('needs every row weighted once one is', () => {
    expect(problems(s => { delete s.rows[2]?.weight; }).join()).toMatch(/weight\b.*is missing/);
  });

  it('needs a promise above a delivered score', () => {
    expect(problems(s => { (s.rows[0]?.cells[G] as { promised: { score: number } }).promised.score = 1; }).join()).toMatch(/must be higher/);
    expect(problems(s => { delete s.rows[0]?.cells[G]?.score; }).join()).toMatch(/needs a delivered score/);
    expect(problems(s => { (s.rows[0]?.cells[G] as { promised: { basis: string } }).promised.basis = 'hope'; }).join()).toMatch(/promise basis/);
  });

  it('needs unique row and scenario ids, known columns and two products', () => {
    expect(problems(s => { (s.rows[1] as { id: string }).id = 'S1'; }).join()).toMatch(/duplicate row id "S1"/);
    expect(problems(s => { s.scenarios = [{ id: 'a', title: 'A', rule: 'promised' }, { id: 'a', title: 'B', rule: 'promised' }]; }).join()).toMatch(/duplicate scenario id/);
    expect(problems(s => { (s.rows[0] as Comparison['rows'][number]).cells['globex-render'] = { value: 1, state: 'verified' }; }).join()).toMatch(/not one of the comparison's products/);
    expect(problems(s => { s.products = [A]; s.rows = []; }).join()).toMatch(/at least two/);
    expect(problems(s => { s.rubric = [{ score: 2, label: 'b' }, { score: 1, label: 'a' }]; }).join()).toMatch(/ascending/);
  });

  it('warns about missing row ids and a scenario without promises', () => {
    const set = clone(demoScorecard);
    delete set.rows[0]?.id;
    delete set.rows[0]?.cells[G]?.promised;
    expect(comparisonWarnings(set)).toHaveLength(2);
    expect(comparisonWarnings(demoScorecard)).toEqual([]);
  });

  it('cleans an edited set: trims text and drops empty optional fields', () => {
    const set = clone(demoScorecard);
    set.title = '  Sheet editor scorecard  ';
    set.scored_by = ' ';
    (set.rows[0] as Comparison['rows'][number]).note = '';
    (set.rows[0] as Comparison['rows'][number]).cells[A] = { value: '  ', state: 'user-observed', source: '', score: 3 };
    const clean = cleanComparison(set);
    expect(clean.title).toBe('Sheet editor scorecard');
    expect('scored_by' in clean).toBe(false);
    expect('note' in (clean.rows[0] as object)).toBe(false);
    expect(clean.rows[0]?.cells[A]).toEqual({ value: null, state: 'user-observed', score: 3 });
    expect(parseCellValue('true')).toBe(true);
    expect(parseCellValue(' ')).toBeNull();
    expect(parseCellValue('Yes')).toBe('Yes');
  });
});

describe('saving a comparison set', () => {
  const base: Comparison = {
    id: 'globex-vs-acme', title: 'Globex vs Acme', subtype: 'sheet-editor', status: 'active', products: [G, A],
    rows: [{ id: 'X1', feature: 'Exports pdf', weight: 2, cells: { [A]: { value: true, state: 'verified', score: 3 } } }],
  };

  it('creates the file in one commit, pretty-printed with a trailing newline', async () => {
    const { client, commits } = recording();
    const result = await saveComparison(client, context, base, null);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path)).toEqual(['data/comparisons/globex-vs-acme.json']);
    const text = commits[0]?.files[0]?.content ?? '';
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "title": "Globex vs Acme"');
    expect(result.comparisons).toEqual([JSON.parse(text)]);
    // The overlay shows the set and links it from its products before the index is rebuilt.
    const overlaid = applyOverlay(demoIndex, [{ ...result, at: '2026-05-10T00:00:00Z' }]);
    expect(overlaid.comparisons.map(c => c.id)).toContain('globex-vs-acme');
    expect(overlaid.products.find(p => p.id === G)?.comparison_ids).toContain('globex-vs-acme');
    await expect(saveComparison(client, context, base, null)).rejects.toBeInstanceOf(ConflictError);
  });

  it('validates before reading or writing', async () => {
    const { client, commits } = recording();
    const bad = clone(base);
    (bad.rows[0] as Comparison['rows'][number]).cells[A] = { value: null, state: 'not-researched', score: 2 };
    await expect(saveComparison(client, context, bad, null)).rejects.toBeInstanceOf(ValidationError);
    expect(commits).toHaveLength(0);
  });

  it('replaces an existing set, and refuses when the stored file moved on', async () => {
    const { client, commits } = recording();
    const edited = clone(demoScorecard);
    (edited.rows[0] as Comparison['rows'][number]).weight = 4;
    await saveComparison(client, context, edited, demoScorecard);
    expect(commits).toHaveLength(1);
    const stored = JSON.parse((await client.readFile('data/comparisons/sheet-editor-scorecard.json', 'main'))?.text ?? '{}') as Comparison;
    expect(stored.rows[0]?.weight).toBe(4);
    // A second edit based on the old version is a conflict.
    await expect(saveComparison(client, context, edited, demoScorecard)).rejects.toBeInstanceOf(ConflictError);
    await expect(saveComparison(client, context, edited, stored)).rejects.toThrow(/nothing was changed/);
  });
});

describe('proposed comparison cells', () => {
  const proposals = demoPendingDossier.proposed.comparison_cells?.['render-pipeline'] ?? {};

  it('replaces value, state and source and keeps score, note and promise', () => {
    const merged = mergeProposedCells(demoScorecard, G, { S1: { value: 'Pivots in 3.2', state: 'verified', source: 'globex-grid#c-001' } });
    expect(merged.applied).toEqual(['S1']);
    expect(merged.addedProduct).toBe(false);
    expect(merged.set.rows[0]?.cells[G]).toEqual({
      ...demoScorecard.rows[0]?.cells[G], value: 'Pivots in 3.2', state: 'verified', source: 'globex-grid#c-001',
    });
    // The input set is not changed.
    expect(demoScorecard.rows[0]?.cells[G]?.value).toBe('Missing in 3.1');
  });

  it('creates missing cells, skips unknown rows and appends a product the set does not list', () => {
    const set = demoIndex.comparisons.find(c => c.id === 'render-pipeline') as Comparison;
    const merged = mergeProposedCells(set, 'acme-pixel-queue', proposals);
    expect(merged.applied).toEqual(['Q1', 'Q2']);
    expect(merged.skipped).toEqual([{ row: 'Q9', reason: 'no row with this id' }]);
    expect(merged.addedProduct).toBe(true);
    expect(merged.set.products).toEqual(['globex-render', 'initech-lumen', 'acme-pixel-queue']);
    expect(merged.set.rows[1]?.cells['acme-pixel-queue']).toEqual({ value: 'Not stated', state: 'not-published', source: 'acme-pixel-queue#c-001' });
    expect(validateComparison(merged.set, { taxonomy: demoTaxonomy })).toEqual([]);
    const none = mergeProposedCells(set, 'acme-pixel-queue', proposals, ['Q9']);
    expect(none.set).toBe(set);
    expect(none.addedProduct).toBe(false);
  });

  it('lists proposals for review with the current value and what accepting adds', () => {
    const rows = proposedCellRows(demoPendingDossier.proposed, 'acme-pixel-queue', [...demoIndex.comparisons]);
    expect(rows.map(r => [r.row, r.usable, r.addsProduct])).toEqual([['Q1', true, true], ['Q2', true, true], ['Q9', false, true]]);
    expect(rows[0]).toMatchObject({ setTitle: 'Render pipeline', feature: 'Drives more than one renderer', current: null });
    expect(proposedCellRows({ comparison_cells: { gone: proposals } }, 'acme-pixel-queue', [])[0]?.reason).toMatch(/no longer exists/);
  });

  it('writes the chosen cells in the same commit as the product proposals and reports skipped ones', async () => {
    const { client, commits } = recording();
    const result = await acceptEvaluation(client, context, {
      branch: demoPendingBranch, productId: 'acme-pixel-queue', proposed: demoPendingDossier.proposed, date: '2026-05-04',
      selection: { status: true, subtype: false, related: [], cells: [{ set: 'render-pipeline', row: 'Q1' }, { set: 'render-pipeline', row: 'Q9' }, { set: 'gone', row: 'Z1' }] },
    });
    expect(result.warning).toBeNull();
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path).sort()).toEqual(['data/comparisons/render-pipeline.json', 'data/products/acme-pixel-queue.json']);
    expect(result.skipped).toEqual(['render-pipeline / Q9: no row with this id', 'gone / Z1: no proposal for this set']);
    const stored = JSON.parse((await client.readFile('data/comparisons/render-pipeline.json', 'main'))?.text ?? '{}') as Comparison;
    expect(stored.products.at(-1)).toBe('acme-pixel-queue');
    expect(stored.rows[0]?.cells['acme-pixel-queue']).toMatchObject({ value: true, state: 'vendor-claim-unverified' });
    expect(stored.rows[1]?.cells['acme-pixel-queue']).toBeUndefined();
    expect(result.write?.comparisons?.map(c => c.id)).toEqual(['render-pipeline']);
  });
});

describe('product facets', () => {
  const record = (): Product => toProductRecord(demoIndex.products.find(p => p.id === A) as never);

  it('strips evaluated_via and the other derived fields', () => {
    expect(Object.keys(record())).not.toContain('evaluated_via');
    expect(record().studios).toEqual(['education', 'healthcare']);
  });

  it('sets and removes summary, studios and adoption scope', () => {
    const basics = { primary_subtype: 'sheet-editor', secondary_subtypes: [], vendor: 'acme-software', website: '', aliases: [], tags: [], relations: [] };
    const set = applyBasics(record(), { ...basics, summary: '  Edits sheets.  ', studios: ['civic'], adoption_scope: 'firm' });
    expect(set).toMatchObject({ summary: 'Edits sheets.', studios: ['civic'], adoption_scope: 'firm' });
    const cleared = applyBasics(set, { ...basics, summary: '', studios: [], adoption_scope: '' });
    for (const key of ['summary', 'studios', 'adoption_scope']) expect(key in cleared).toBe(false);
    const untouched = applyBasics(set, basics);
    expect(untouched.studios).toEqual(['civic']);
  });

  it('validates the facets against the taxonomy', () => {
    expect(validateProduct(record(), { taxonomy: demoTaxonomy })).toEqual([]);
    const bad = { ...record(), studios: ['moon-base'], adoption_scope: 'galaxy', summary: 'x'.repeat(301) };
    const problems = validateProduct(bad, { taxonomy: demoTaxonomy }).join('\n');
    expect(problems).toMatch(/studios\[0\]: is not a known studio/);
    expect(problems).toMatch(/adoption_scope: is not a known adoption scope/);
    expect(problems).toMatch(/summary: must be at most 300/);
  });

  it('filters products by studio through the query string', () => {
    const filters = parseFilters(new URLSearchParams('studio=workplace'));
    expect(filters.studio).toBe('workplace');
    expect(serializeFilters(filters).toString()).toBe('studio=workplace');
    expect(filterProducts(demoIndex.products, filters).map(p => p.id)).toEqual([G]);
    expect(filterProducts(demoIndex.products, DEFAULT_FILTERS)).toHaveLength(demoIndex.products.length);
  });
});
