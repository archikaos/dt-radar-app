import { describe, expect, it } from 'vitest';
import { demoIndex, demoTaxonomy } from '../fixtures/demo.ts';
import { ConflictError, ValidationError } from '../src/lib/client.ts';
import type { CommitInput, RepoClient } from '../src/lib/client.ts';
import { paths } from '../src/config.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { parseFrontMatter, serializeFrontMatter, serializeJson } from '../src/lib/frontmatter.ts';
import { GitHubClient } from '../src/lib/github.ts';
import {
  declinePlanEntry, entryTag, markPlanMerged, mergedIds, mergeProducts, remapMigrationMap, repoFromTexts,
} from '../src/lib/merge.ts';
import type { PlanEntry } from '../src/lib/merge.ts';
import { applyOverlay } from '../src/lib/overlay.ts';
import { commitMerge, declineMerge, mergeProductsNow, previewMerge, readMergePlan } from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';
import { inboxOf, timelineOf } from '../src/lib/timeline.ts';
import type { CaptureFrontMatter, Comparison, NoteFrontMatter, Product, UpdateEntry, UpdatesFile } from '../src/lib/types.ts';
import { validateUpdatesFile } from '../src/lib/validators.ts';

const DATE = '2026-12-22';

// ---------- synthetic files for the pure port ----------

function product(partial: Partial<Product> & Pick<Product, 'id' | 'name'>): Product {
  return {
    aliases: [], previous_names: [], vendor: 'acme-software', primary_subtype: 'sheet-editor', secondary_subtypes: [],
    status: 'discovered', status_history: [{ date: '2026-01-01', from: null, to: 'discovered', reason: 'synthetic' }],
    host_platforms: [], kind: 'software', origin: 'commercial', host_versions: [], license_model: 'unknown', offices: [],
    relations: [], tags: [], created: '2026-01-01', created_by: 'human',
    ...partial,
  };
}

function files(extra: Record<string, string | null> = {}): Record<string, string | null> {
  const products = [
    product({
      id: 'acme-sheets', name: 'Acme Sheets', aliases: ['Acme Sheets Pro'], host_platforms: ['desktop'], host_versions: ['5'],
      relations: [{ type: 'similar_to', product: 'globex-grid' }],
    }),
    product({
      id: 'acme-sheets-addin', name: 'Acme Sheets Add-in', aliases: ['ACME sheets pro', 'Sheets Plug'], primary_subtype: 'sheet-addin',
      previous_names: ['Acme Old Addin'], host_platforms: ['plugin'], host_versions: ['4'], tags: ['tables'], status: 'evaluating',
      status_history: [
        { date: '2026-01-01', from: null, to: 'discovered', reason: 'synthetic' },
        { date: '2026-02-01', from: 'discovered', to: 'evaluating', reason: 'synthetic' },
      ],
      website: 'https://acme.example/addin', created: '2025-12-01', legacy: { source_row: 'row-9' },
      relations: [{ type: 'extends', product: 'acme-sheets' }, { type: 'similar_to', product: 'globex-grid', note: 'twin' }],
    }),
    product({
      id: 'globex-grid', name: 'Globex Grid', vendor: 'globex-labs',
      relations: [{ type: 'similar_to', product: 'acme-sheets' }, { type: 'pairs_with', product: 'acme-sheets-addin' }, { type: 'pairs_with', product: 'acme-sheets' }],
    }),
  ];
  const out: Record<string, string | null> = {};
  for (const p of products) out[`data/products/${p.id}.json`] = serializeJson(p);
  const note: NoteFrontMatter = {
    id: '2026-03-01-addin-demo-a1b2', title: 'Add-in demo', kind: 'demo', date: '2026-03-01',
    products: [{ id: 'acme-sheets', relevance: 'mentioned' }, { id: 'acme-sheets-addin', relevance: 'primary' }, { id: 'globex-grid', relevance: 'mentioned' }],
    attendees: [], created_by: 'human',
  };
  out['data/notes/2026/2026-03-01-addin-demo-a1b2.md'] = serializeFrontMatter(note, '## Demo\n\nSynthetic body.\n');
  const wide: Comparison = {
    id: 'sheet-tools', title: 'Sheet tools', subtype: 'sheet-editor', status: 'active',
    products: ['acme-sheets-addin', 'acme-sheets', 'globex-grid'],
    rows: [
      { id: 'R1', feature: 'Pivot', cells: { 'acme-sheets-addin': { value: 'addin', state: 'verified' }, 'acme-sheets': { value: 'kept', state: 'verified' } } },
      { id: 'R2', feature: 'Import', cells: { 'acme-sheets-addin': { value: true, state: 'verified', source: 'acme-sheets-addin#c-001' }, 'globex-grid': { value: false, state: 'verified' } } },
      { id: 'R3', feature: 'Export', cells: { 'acme-sheets': { value: 'kept', state: 'verified' }, 'acme-sheets-addin': { value: 'addin', state: 'verified' } } },
    ],
  };
  const pair: Comparison = {
    id: 'acme-pair', title: 'Acme pair', subtype: 'sheet-editor', status: 'active', products: ['acme-sheets', 'acme-sheets-addin'],
    rows: [{ feature: 'Anything', cells: { 'acme-sheets': { value: 1, state: 'verified' } } }],
  };
  out['data/comparisons/sheet-tools.json'] = serializeJson(wide);
  out['data/comparisons/acme-pair.json'] = serializeJson(pair);
  out['data/dossiers/acme-sheets-addin.json'] = serializeJson({
    id: 'acme-sheets-addin', dossier_version: 3, generated_at: '2026-02-02T00:00:00Z', claims: [{ id: 'c-001' }],
    proposed: { comparison_cells: { 'sheet-tools': { R2: { value: true, state: 'verified', source: 'acme-sheets-addin#c-001' } } } },
  });
  return { ...out, ...extra };
}

const parse = (text: string | null | undefined) => JSON.parse(text ?? 'null');

describe('mergeProducts (port)', () => {
  it('renames on request and unions aliases, keeping the old name as the first alias', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE, { name: 'Acme Sheets Suite' });
    const kept = parse(result.changes.get('data/products/acme-sheets.json')) as Product;
    expect(kept.name).toBe('Acme Sheets Suite');
    // "ACME sheets pro" is the same name as the existing alias by name key, so it is not added again.
    expect(kept.aliases).toEqual(['Acme Sheets', 'Acme Sheets Pro', 'Acme Sheets Add-in', 'Sheets Plug']);
    expect(kept.previous_names).toEqual(['Acme Old Addin']);
    expect(kept.host_platforms).toEqual(['desktop', 'plugin']);
    expect(kept.host_versions).toEqual(['4', '5']);
    expect(kept.secondary_subtypes).toEqual(['sheet-addin']);
    expect(kept.website).toBe('https://acme.example/addin');
    expect(kept.created).toBe('2025-12-01');
    expect(kept.legacy?.merged_from).toEqual([{
      id: 'acme-sheets-addin', name: 'Acme Sheets Add-in', merged_on: DATE, status: 'evaluating',
      status_history: (parse(files()['data/products/acme-sheets-addin.json']) as Product).status_history,
      vendor: 'acme-software', primary_subtype: 'sheet-addin', website: 'https://acme.example/addin', legacy: { source_row: 'row-9' },
    }]);
    expect(result.report[0]).toBe('acme-sheets renamed "Acme Sheets" -> "Acme Sheets Suite" (old name kept as an alias)');
    expect(result.review.join(' ')).toContain('added as a secondary subtype');
    expect(result.review.join(' ')).toContain('had status "evaluating"');
    expect(result.changes.get('data/products/acme-sheets-addin.json')).toBeNull();
  });

  it('re-targets relations, drops the self-relation and de-duplicates', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const kept = parse(result.changes.get('data/products/acme-sheets.json')) as Product;
    // "extends acme-sheets" would point at itself; the add-in's similar_to globex-grid repeats the kept one.
    expect(kept.relations).toEqual([{ type: 'similar_to', product: 'globex-grid' }]);
    const other = parse(result.changes.get('data/products/globex-grid.json')) as Product;
    expect(other.relations).toEqual([{ type: 'similar_to', product: 'acme-sheets' }, { type: 'pairs_with', product: 'acme-sheets' }]);
    expect(result.report).toContain('globex-grid: relations now point at acme-sheets');
  });

  it('re-targets note front matter, keeps primary relevance and the body', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const note = parseFrontMatter<NoteFrontMatter>(result.changes.get('data/notes/2026/2026-03-01-addin-demo-a1b2.md') as string);
    expect(note.front.products).toEqual([{ id: 'acme-sheets', relevance: 'primary' }, { id: 'globex-grid', relevance: 'mentioned' }]);
    expect(note.body).toContain('Synthetic body.');
  });

  it('moves a comparison column; the kept cell wins either way round', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const set = parse(result.changes.get('data/comparisons/sheet-tools.json')) as Comparison;
    expect(set.products).toEqual(['acme-sheets', 'globex-grid']);
    expect(set.rows[0]?.cells).toEqual({ 'acme-sheets': { value: 'kept', state: 'verified' } });
    expect(set.rows[2]?.cells).toEqual({ 'acme-sheets': { value: 'kept', state: 'verified' } });
    // The removed product's only cell moves to the kept column; its claim reference follows the moved dossier.
    expect(set.rows[1]?.cells['acme-sheets']).toEqual({ value: true, state: 'verified', source: 'acme-sheets#c-001' });
    expect(result.review.filter(r => r.includes("acme-sheets's is kept"))).toHaveLength(2);
  });

  it('deletes a comparison set left with fewer than two products', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    expect(result.changes.get('data/comparisons/acme-pair.json')).toBeNull();
    expect(result.review).toContain('comparison acme-pair compared only products that are now one record; it was removed (it stays in git history).');
  });

  it('moves the dossier when the kept product has none', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const moved = parse(result.changes.get('data/dossiers/acme-sheets.json'));
    expect(moved.id).toBe('acme-sheets');
    expect(moved.proposed.comparison_cells['sheet-tools'].R2.source).toBe('acme-sheets#c-001');
    expect(moved.claims).toEqual([{ id: 'c-001' }]);
    expect(result.changes.get('data/dossiers/acme-sheets-addin.json')).toBeNull();
    expect(result.report).toContain('dossier of acme-sheets-addin moved to acme-sheets (id changed; evidence unchanged)');
  });

  it('retires the removed dossier when the kept product has its own, and records its version', () => {
    const own = serializeJson({ id: 'acme-sheets', dossier_version: 1, generated_at: '2026-01-05T00:00:00Z', proposed: {} });
    const result = mergeProducts(repoFromTexts(files({ 'data/dossiers/acme-sheets.json': own })), 'acme-sheets', ['acme-sheets-addin'], DATE);
    expect(result.changes.has('data/dossiers/acme-sheets.json')).toBe(false);
    expect(result.changes.get('data/dossiers/acme-sheets-addin.json')).toBeNull();
    const kept = parse(result.changes.get('data/products/acme-sheets.json')) as Product;
    expect((kept.legacy?.merged_from as { dossier?: unknown }[])[0]?.dossier).toEqual({ dossier_version: 3, generated_at: '2026-02-02T00:00:00Z' });
    expect(result.review.some(r => r.includes('had its own dossier'))).toBe(true);
    // Claim references are not renamed when the dossier does not move.
    const set = parse(result.changes.get('data/comparisons/sheet-tools.json')) as Comparison;
    expect(set.rows[1]?.cells['acme-sheets']?.source).toBe('acme-sheets-addin#c-001');
  });

  it('flags a vendor left without products', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['globex-grid'], DATE);
    expect(result.review).toContain('vendor "globex-labs" no longer has a product; delete data/vendors/globex-labs.json if it is not needed.');
    expect(result.review).toContain('globex-grid had vendor "globex-labs"; kept "acme-software".');
  });

  it('refuses unknown products and keeping a product it also removes', () => {
    const repo = repoFromTexts(files());
    expect(() => mergeProducts(repo, 'ghost', ['acme-sheets'], DATE)).toThrow('product "ghost" not found');
    expect(() => mergeProducts(repo, 'acme-sheets', ['ghost'], DATE)).toThrow('product "ghost" not found');
    expect(() => mergeProducts(repo, 'acme-sheets', ['acme-sheets'], DATE)).toThrow('both kept and removed');
    expect(() => mergeProducts(repo, 'acme-sheets', [], DATE)).toThrow('at least one product');
  });

  it('maps removed ids to the kept product', () => {
    const result = mergeProducts(repoFromTexts(files()), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const kept = parse(result.changes.get('data/products/acme-sheets.json')) as Product;
    expect(mergedIds([kept]).get('acme-sheets-addin')).toBe('acme-sheets');
    expect(mergedIds([product({ id: 'x', name: 'X' })]).size).toBe(0);
  });
});

describe('mergeProducts: captures and timelines', () => {
  const CAPTURE = 'data/captures/2026/2026-05-02-addin-news-a1b2.md';
  const OTHER = 'data/captures/2026/2026-05-03-grid-news-c3d4.md';
  const BODY = '\n\r\nAdd-in news  \n\n---\nThe add-in reads csv files from version 2.\t\n\n\n';
  const front = (id: string, products: string[]): CaptureFrontMatter => ({
    id, date: id.slice(0, 10), received: `${id.slice(0, 10)}T08:00:00Z`, channel: 'manual', origin: 'newsletter', subject: 'Synthetic news', products, triage: 'filed',
  });
  const captureText = (id: string, products: string[]) => `---\n${JSON.stringify(front(id, products), null, 2)}\n---${BODY}`;
  const entry = (id: string, statement: string): UpdateEntry => ({
    id, date: '2026-05-01', recorded: '2026-05-02', type: 'feature', statement, quote: 'The add-in reads csv files from version 2.',
    capture: '2026-05-02-addin-news-a1b2', state: 'vendor-claim',
  });
  const timeline = (id: string, entries: UpdateEntry[]) => serializeJson({ id, entries });
  const extra = () => ({
    [CAPTURE]: captureText('2026-05-02-addin-news-a1b2', ['acme-sheets-addin', 'acme-sheets', 'globex-grid']),
    [OTHER]: captureText('2026-05-03-grid-news-c3d4', ['globex-grid']),
    'data/updates/acme-sheets-addin.json': timeline('acme-sheets-addin', [entry('u-001', 'Addin one.'), { ...entry('u-002', 'Addin two.'), promised: true, retracted: { on: '2026-05-05', reason: 'Wrong' } }]),
  });

  it('files the captures of the removed product under the kept one and leaves their text alone', () => {
    const result = mergeProducts(repoFromTexts(files(extra())), 'acme-sheets', ['acme-sheets-addin'], DATE);
    const text = result.changes.get(CAPTURE) as string;
    expect(parseFrontMatter<CaptureFrontMatter>(text).front).toEqual(front('2026-05-02-addin-news-a1b2', ['acme-sheets', 'globex-grid']));
    expect(text.endsWith(`---${BODY}`)).toBe(true);
    expect(result.changes.has(OTHER)).toBe(false);
    expect(result.report).toContain('capture 2026-05-02-addin-news-a1b2: filed under acme-sheets');
  });

  it('creates the kept timeline from the removed one when the kept product had none', () => {
    const result = mergeProducts(repoFromTexts(files(extra())), 'acme-sheets', ['acme-sheets-addin'], DATE);
    expect(result.changes.get('data/updates/acme-sheets-addin.json')).toBeNull();
    const text = result.changes.get('data/updates/acme-sheets.json') as string;
    const moved = parse(text) as UpdatesFile;
    expect(text).toBe(`${JSON.stringify(moved, null, 2)}\n`);
    expect(Object.keys(moved)).toEqual(['id', 'entries']);
    expect(moved.id).toBe('acme-sheets');
    expect(moved.entries).toEqual([entry('u-001', 'Addin one.'), { ...entry('u-002', 'Addin two.'), promised: true, retracted: { on: '2026-05-05', reason: 'Wrong' } }]);
    expect(result.report).toContain('timeline of acme-sheets-addin: 2 entries moved to acme-sheets');
  });

  it('appends to an existing kept timeline and continues its numbering', () => {
    const kept = timeline('acme-sheets', [entry('u-001', 'Kept one.'), entry('u-007', 'Kept seven.')]);
    const grid = timeline('globex-grid', [entry('u-001', 'Grid one.')]);
    const texts = files({ ...extra(), 'data/updates/acme-sheets.json': kept, 'data/updates/globex-grid.json': grid });
    const result = mergeProducts(repoFromTexts(texts), 'acme-sheets', ['acme-sheets-addin', 'globex-grid'], DATE);
    const moved = parse(result.changes.get('data/updates/acme-sheets.json')) as UpdatesFile;
    expect(moved.entries.map(e => [e.id, e.statement])).toEqual([
      ['u-001', 'Kept one.'], ['u-007', 'Kept seven.'], ['u-008', 'Addin one.'], ['u-009', 'Addin two.'], ['u-010', 'Grid one.'],
    ]);
    expect(moved.entries[3]?.retracted).toEqual({ on: '2026-05-05', reason: 'Wrong' });
    expect(validateUpdatesFile(moved)).toEqual([]);
    expect(result.changes.get('data/updates/acme-sheets-addin.json')).toBeNull();
    expect(result.changes.get('data/updates/globex-grid.json')).toBeNull();
    expect(parseFrontMatter<CaptureFrontMatter>(result.changes.get(CAPTURE) as string).front.products).toEqual(['acme-sheets']);
    expect(parseFrontMatter<CaptureFrontMatter>(result.changes.get(OTHER) as string).front.products).toEqual(['acme-sheets']);
  });

  it('leaves the kept timeline untouched when no removed product has one', () => {
    const texts = files({ [OTHER]: captureText('2026-05-03-grid-news-c3d4', ['globex-grid']), 'data/updates/acme-sheets.json': timeline('acme-sheets', [entry('u-001', 'Kept one.')]) });
    const result = mergeProducts(repoFromTexts(texts), 'acme-sheets', ['acme-sheets-addin'], DATE);
    expect([...result.changes.keys()].some(path => path.startsWith('data/updates/') || path.startsWith('data/captures/'))).toBe(false);
  });

  it('names a timeline file that cannot be read', () => {
    expect(() => repoFromTexts(files({ 'data/updates/acme-sheets.json': '{"id":"acme-sheets"}' }))).toThrow('data/updates/acme-sheets.json could not be read');
  });
});

describe('merge plan (port)', () => {
  const plan: PlanEntry[] = [
    { kind: 'near_duplicate', products: ['globex-grid', 'globex-tabulate'], proposal: 'Probably one product.', applied: false },
    { kind: 'not_software', products: ['acme-sheets-addin'], proposal: 'Review.', applied: false },
    { kind: 'edition', products: ['acme-sheets', 'acme-sheets-addin'], proposal: 'Editions.', applied: false },
  ];

  it('marks covered entries and the named entry applied, without touching the input', () => {
    const marked = markPlanMerged(plan, 'acme-sheets', ['acme-sheets-addin'], DATE);
    expect(marked?.plan[2]).toMatchObject({ applied: true, decision: 'merged', decided_on: DATE, kept: 'acme-sheets' });
    // A single-product entry naming only the removed product is covered too, as in the CLI.
    expect(marked?.plan[1]).toMatchObject({ applied: true, decision: 'merged' });
    expect(marked?.plan[0]?.applied).toBe(false);
    expect(plan[2]?.applied).toBe(false);
    expect(markPlanMerged(plan, 'globex-grid', ['acme-sheets'], DATE, 0)?.plan[0]).toMatchObject({ applied: true, kept: 'globex-grid' });
    expect(markPlanMerged(plan, 'x', ['y'], DATE)).toBeNull();
  });

  it('records a decline with a reason and refuses decided entries', () => {
    const next = declinePlanEntry(plan, 2, ' Separate products ', DATE);
    expect(next[2]).toMatchObject({ decision: 'kept-separate', reason: 'Separate products', applied: false, decided_on: DATE });
    expect(() => declinePlanEntry(next, 2, 'again', DATE)).toThrow('already decided');
    expect(() => declinePlanEntry(plan, 2, '  ', DATE)).toThrow('reason');
    expect(() => declinePlanEntry(plan, 9, 'x', DATE)).toThrow('no merge plan entry 10');
  });

  it('remaps the migration map and tags entries', () => {
    const out = remapMigrationMap(JSON.stringify({ n1: { product: 'globex-tabulate' }, n2: { product: 'acme-sheets' } }), 'globex-grid', ['globex-tabulate']);
    expect(out?.changed).toBe(1);
    expect(JSON.parse(out?.text ?? '{}').n1.product).toBe('globex-grid');
    expect(remapMigrationMap('{}', 'a', ['b'])).toBeNull();
    expect(plan.map(entryTag)).toEqual(['merge', 'review', 'merge']);
  });
});

// ---------- the write action, against the demo repository ----------

const context: WriteContext = {
  taxonomy: demoTaxonomy,
  productIds: new Set(demoIndex.products.map(p => p.id)),
  vendorIds: new Set(demoIndex.vendors.map(v => v.id)),
};

function recording(): { client: RepoClient; commits: CommitInput[] } {
  const client = new DemoClient();
  const commits: CommitInput[] = [];
  const original = client.commitFiles.bind(client);
  client.commitFiles = async input => { commits.push(input); return original(input); };
  return { client, commits };
}
const read = async (client: RepoClient, path: string) => (await client.readFile(path, 'main'))?.text ?? null;
const merge = { keep: 'initech-tabulate', removes: ['globex-grid'], date: DATE };

describe('previewMerge and commitMerge', () => {
  it('reads the touched files, previews the change and commits it as one commit with deletions', async () => {
    const { client, commits } = recording();
    const preview = await previewMerge(client, context, demoIndex, merge);
    expect(preview.errors).toEqual([]);
    expect(commits).toHaveLength(0);
    const deleted = preview.files.filter(f => f.content === null).map(f => f.path).sort();
    expect(deleted).toEqual(['data/dossiers/globex-grid.json', 'data/products/globex-grid.json']);
    const written = preview.files.filter(f => f.content !== null).map(f => f.path).sort();
    expect(written).toEqual([
      'data/comparisons/sheet-editor-scorecard.json', 'data/comparisons/sheet-editors.json',
      'data/dossiers/initech-tabulate.json',
      'data/notes/2026/2026-03-02-acme-sheets-demo-a1b2.md', 'data/notes/2026/2026-04-10-globex-grid-trial-c3d4.md',
      'data/products/acme-sheets.json', 'data/products/initech-tabulate.json',
      paths.mergePlan, paths.migrationMap,
    ]);
    expect(preview.report).toContain('merge plan entry 1 (near_duplicate) marked applied');
    expect(preview.report).toContain('1 migration map row(s) now map to initech-tabulate');
    expect(preview.write.dossierMoves).toEqual({ 'globex-grid': 'initech-tabulate' });

    const result = await commitMerge(client, preview);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.message).toBe('merge globex-grid into initech-tabulate');
    expect(await read(client, 'data/products/globex-grid.json')).toBeNull();
    expect(await read(client, 'data/dossiers/globex-grid.json')).toBeNull();
    expect(parse(await read(client, 'data/dossiers/initech-tabulate.json')).id).toBe('initech-tabulate');
    expect((parse(await read(client, 'data/products/acme-sheets.json')) as Product).relations).toEqual([{ type: 'similar_to', product: 'initech-tabulate' }]);
    expect(parse(await read(client, paths.mergePlan))[0]).toMatchObject({ applied: true, decision: 'merged', kept: 'initech-tabulate' });
    expect(parse(await read(client, paths.migrationMap))['row-0002'].product).toBe('initech-tabulate');

    // The overlay shows the merge before the index is rebuilt.
    const shown = applyOverlay(demoIndex, [{ ...result, at: '2026-12-22T00:00:00Z' }]);
    expect(shown.products.some(p => p.id === 'globex-grid')).toBe(false);
    const kept = shown.products.find(p => p.id === 'initech-tabulate');
    expect(kept?.aliases).toContain('Globex Grid');
    expect(kept?.dossier?.dossier_version).toBe(1);
    expect(kept?.relations_in).toEqual([{ type: 'similar_to', product: 'acme-sheets' }]);
    expect(kept?.note_ids).toHaveLength(2);
    expect(shown.comparisons.find(c => c.id === 'sheet-editors')?.products).toEqual(['acme-sheets', 'initech-tabulate']);
    expect(shown.notes.find(n => n.id === '2026-04-10-globex-grid-trial-c3d4')?.products).toEqual([{ id: 'initech-tabulate', relevance: 'primary' }]);
  });

  it('moves the timeline and the captures of the removed product in the same commit', async () => {
    const { client, commits } = recording();
    const capturePath = 'data/captures/2026/2026-04-20-acme-sheets-4-2-a1b2.md';
    const before = (await read(client, capturePath)) as string;
    const preview = await previewMerge(client, context, demoIndex, { keep: 'globex-grid', removes: ['acme-sheets'], date: DATE });
    expect(preview.errors).toEqual([]);
    expect(preview.report).toContain('timeline of acme-sheets: 3 entries moved to globex-grid');
    expect(preview.report).toContain('capture 2026-04-20-acme-sheets-4-2-a1b2: filed under globex-grid');
    expect(preview.files.find(f => f.path === 'data/updates/acme-sheets.json')?.content).toBeNull();
    expect(preview.files.some(f => f.path === 'data/updates/globex-grid.json' && f.content !== null)).toBe(true);
    expect(preview.files.some(f => f.path === capturePath && f.content !== null)).toBe(true);
    // The capture nobody was assigned to is not read or written.
    expect(preview.files.some(f => f.path.includes('offline-mode-rumour'))).toBe(false);

    const result = await commitMerge(client, preview);
    expect(commits).toHaveLength(1);
    expect(await read(client, 'data/updates/acme-sheets.json')).toBeNull();
    const moved = parse(await read(client, 'data/updates/globex-grid.json')) as UpdatesFile;
    expect(moved.id).toBe('globex-grid');
    expect(moved.entries.map(e => e.id)).toEqual(['u-001', 'u-002', 'u-003']);
    expect(moved.entries.map(e => e.type)).toEqual(['release', 'pricing', 'roadmap']);
    const after = (await read(client, capturePath)) as string;
    expect(parseFrontMatter<CaptureFrontMatter>(after).front.products).toEqual(['globex-grid']);
    expect(after.slice(after.indexOf('\n---', 3))).toBe(before.slice(before.indexOf('\n---', 3)));

    // The overlay shows the kept product with the timeline and the capture before the index is rebuilt.
    const shown = applyOverlay(demoIndex, [{ ...result, at: '2026-12-22T00:00:00Z' }]);
    const kept = shown.products.find(p => p.id === 'globex-grid');
    expect(timelineOf(kept as NonNullable<typeof kept>).map(e => e.id)).toEqual(['u-002', 'u-003', 'u-001']);
    expect(kept?.capture_ids).toEqual(['2026-04-20-acme-sheets-4-2-a1b2']);
    expect(shown.captures.find(c => c.id === '2026-04-20-acme-sheets-4-2-a1b2')?.products).toEqual(['globex-grid']);
    expect(inboxOf(shown)).toHaveLength(1);
  });

  it('reads the timeline from the repository, not from the index', async () => {
    const { client } = recording();
    const path = 'data/updates/acme-sheets.json';
    const file = await client.readFile(path, 'main');
    const stored = parse(file?.text) as UpdatesFile;
    const head = await client.getHead();
    // A fourth entry that the loaded index does not list yet.
    await client.commitFiles({
      message: 'synthetic: one more entry',
      files: [{ path, content: serializeJson({ ...stored, entries: [...stored.entries, { ...stored.entries[0], id: 'u-004', statement: 'Recorded after the index was built.' }] }) }],
      base: { commitSha: head.commitSha, shas: { [path]: file?.sha ?? null } },
    });
    const { write } = await mergeProductsNow(client, context, demoIndex, { keep: 'globex-grid', removes: ['acme-sheets'], date: DATE });
    expect(write).not.toBeNull();
    expect((parse(await read(client, 'data/updates/globex-grid.json')) as UpdatesFile).entries.map(e => e.statement).at(-1)).toBe('Recorded after the index was built.');
  });

  it('works without a merge plan or migration map', async () => {
    const { client } = recording();
    const head = await client.getHead();
    await client.commitFiles({
      message: 'drop migration files', files: [{ path: paths.mergePlan, content: null }, { path: paths.migrationMap, content: null }],
      base: { commitSha: head.commitSha, shas: { [paths.mergePlan]: (await client.readFile(paths.mergePlan, 'main'))?.sha ?? null, [paths.migrationMap]: (await client.readFile(paths.migrationMap, 'main'))?.sha ?? null } },
    });
    expect(await readMergePlan(client)).toEqual({ exists: false, entries: [] });
    const preview = await previewMerge(client, context, demoIndex, merge);
    expect(preview.errors).toEqual([]);
    expect(preview.files.some(f => f.path.startsWith('migration/'))).toBe(false);
  });

  it('refuses a merge that introduces validation errors, but not one that keeps existing errors', async () => {
    const { client } = recording();
    const put = async (id: string, patch: Partial<Product>) => {
      const path = paths.product(id);
      const file = await client.readFile(path, 'main');
      const head = await client.getHead();
      await client.commitFiles({ message: 'x', files: [{ path, content: serializeJson({ ...parse(file?.text), ...patch }) }], base: { commitSha: head.commitSha, shas: { [path]: file?.sha ?? null } } });
    };
    await put('globex-grid', { offices: ['atlantis'] });
    const bad = await previewMerge(client, context, demoIndex, merge);
    expect(bad.errors.some(e => e.startsWith('data/products/initech-tabulate.json: offices[0]'))).toBe(true);
    await expect(commitMerge(client, bad)).rejects.toBeInstanceOf(ValidationError);
    expect((await mergeProductsNow(client, context, demoIndex, merge)).write).toBeNull();
    expect(await read(client, 'data/products/globex-grid.json')).not.toBeNull();

    await put('initech-tabulate', { offices: ['atlantis'] });
    expect((await previewMerge(client, context, demoIndex, merge)).errors).toEqual([]);
  });

  it('checks a merge-plan entry against the stored plan', async () => {
    const { client } = recording();
    const entry = { index: 2, products: ['acme-sheets', 'acme-sheets-connector'] };
    await expect(previewMerge(client, context, demoIndex, { keep: 'acme-sheets', removes: ['acme-sheets-connector'], date: DATE, plan: { index: 2, products: ['other'] } }))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(previewMerge(client, context, demoIndex, { keep: 'acme-sheets', removes: ['acme-sheets-connector'], date: DATE, plan: { index: 0, products: ['acme-sheets', 'acme-sheets-connector'] } }))
      .rejects.toBeInstanceOf(ConflictError);
    await expect(previewMerge(client, context, demoIndex, { keep: 'acme-pixel-queue', removes: [], date: DATE, plan: { index: 1, products: ['acme-pixel-queue'] } }))
      .rejects.toThrow('names one product');
    const { write } = await mergeProductsNow(client, context, demoIndex, { keep: 'acme-sheets-connector', removes: ['acme-sheets'], date: DATE, plan: entry });
    expect(write).not.toBeNull();
    const stored = parse(await read(client, paths.mergePlan)) as PlanEntry[];
    expect(stored[2]).toMatchObject({ applied: true, decision: 'merged', kept: 'acme-sheets-connector' });
    await expect(previewMerge(client, context, demoIndex, { keep: 'acme-sheets-connector', removes: ['acme-sheets'], date: DATE, plan: entry }))
      .rejects.toThrow('already decided');
  });

  it('declines an entry with a reason, touching only the plan', async () => {
    const { client, commits } = recording();
    await expect(declineMerge(client, { index: 1, products: ['acme-pixel-queue'], reason: ' ', date: DATE })).rejects.toBeInstanceOf(ValidationError);
    await declineMerge(client, { index: 1, products: ['acme-pixel-queue'], reason: 'It is software', date: DATE });
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path)).toEqual([paths.mergePlan]);
    expect(commits[0]?.message).toBe('merge plan: keep acme-pixel-queue separate');
    const plan = await readMergePlan(client);
    expect(plan.entries[1]).toMatchObject({ decision: 'kept-separate', reason: 'It is software', decided_on: DATE, applied: false });
    await expect(declineMerge(client, { index: 1, products: ['acme-pixel-queue'], reason: 'again', date: DATE })).rejects.toThrow('already decided');
  });
});

describe('the commit tree of a merge', () => {
  it('sends deletions as tree entries with a null sha, in one commit', async () => {
    const preview = await previewMerge(new DemoClient(), context, demoIndex, merge);
    const calls: { method: string; url: string; body: unknown }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input).replace('https://api.github.com/repos/someone/data-repo', '');
      const method = init.method ?? 'GET';
      calls.push({ method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
      // The head has not moved since the preview, so no file is re-read.
      if (method === 'GET' && url === '/git/ref/heads/main') return reply({ object: { sha: preview.base.commitSha } });
      if (method === 'GET' && url.startsWith('/git/commits/')) return reply({ tree: { sha: 'tree1' } });
      if (method === 'POST' && url === '/git/trees') return reply({ sha: 'tree2' }, 201);
      if (method === 'POST' && url === '/git/commits') return reply({ sha: 'commit2' }, 201);
      if (method === 'PATCH') return reply({});
      return reply({ message: 'Not Found' }, 404);
    }) as typeof fetch;
    const github = new GitHubClient({ owner: 'someone', repo: 'data-repo', token: 'test-token-not-real', fetchImpl });
    const result = await commitMerge(github, preview);
    expect(result.commitSha).toBe('commit2');
    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual(['GET /git/ref/heads/main', `GET /git/commits/${preview.base.commitSha}`, 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
    const tree = (calls[2]?.body as { base_tree: string; tree: Record<string, unknown>[] });
    expect(tree.base_tree).toBe('tree1');
    expect(tree.tree).toContainEqual({ path: 'data/products/globex-grid.json', mode: '100644', type: 'blob', sha: null });
    expect(tree.tree).toContainEqual({ path: 'data/dossiers/globex-grid.json', mode: '100644', type: 'blob', sha: null });
    const kept = tree.tree.find(e => e.path === 'data/products/initech-tabulate.json');
    expect(kept).toMatchObject({ mode: '100644', type: 'blob' });
    expect(typeof kept?.content).toBe('string');
    expect(tree.tree.find(e => e.path === paths.mergePlan)).toBeDefined();
    expect(tree.tree).toHaveLength(preview.files.length);
    expect((calls[3]?.body as { message: string }).message).toBe('merge globex-grid into initech-tabulate');
  });

  it('still refuses paths outside data/ other than the merge plan files', async () => {
    const github = new GitHubClient({ owner: 'someone', repo: 'data-repo', token: 't', fetchImpl: (async () => new Response('{}')) as typeof fetch });
    await expect(github.commitFiles({ message: 'm', files: [{ path: 'migration/raw/x.json', content: 'x' }], base: { commitSha: 'h', shas: {} } })).rejects.toThrow(/outside data/);
    await expect(github.commitFiles({ message: 'm', files: [{ path: 'data/../x', content: null }], base: { commitSha: 'h', shas: {} } })).rejects.toThrow(/outside data/);
  });
});
