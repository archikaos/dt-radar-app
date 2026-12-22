import { describe, expect, it } from 'vitest';
import { demoDossiers, demoIndex, demoTaxonomy } from '../fixtures/demo.ts';
import { comparableSubtypes, deriveCompareRows, onlyDifferences } from '../src/lib/compare.ts';
import {
  DEFAULT_FILTERS, filterProducts, findNearDuplicates, groupByType, parseFilters, serializeFilters, sortProducts,
} from '../src/lib/filters.ts';
import { valueToText } from '../src/lib/format.ts';
import { excerpt, FrontMatterError, parseFrontMatter, serializeFrontMatter } from '../src/lib/frontmatter.ts';
import { buildNoteFrontMatter } from '../src/lib/records.ts';
import { evalRequestId, isSlug, nameKey, noteId, randomSuffix, slugify, truncateSlug, uniqueId, utcStamp } from '../src/lib/slug.ts';
import { daysUntil } from '../src/lib/storage.ts';
import { parseAttendees } from '../src/screens/AddNote.tsx';

describe('slug and id rules (same as the data repository)', () => {
  it('slugifies names', () => {
    expect(slugify('Acme Sheets')).toBe('acme-sheets');
    expect(slugify('  Globex   Render!! ')).toBe('globex-render');
    expect(slugify('R&D Tools')).toBe('r-and-d-tools');
    expect(slugify('C++ Helper')).toBe('c-plus-plus-helper');
    expect(slugify("Pat's Caf\u00e9 \u2019Tool\u2019")).toBe('pats-cafe-tool');
    expect(slugify('Gl\u00f6bex \u00c5ngstr\u00f6m')).toBe('globex-angstrom');
    expect(slugify('v2.0 (beta)')).toBe('v2-0-beta');
    expect(slugify('\u65e5\u672c\u8a9e')).toBe('');
  });

  it('recognises valid ids', () => {
    expect(isSlug('acme-sheets-2')).toBe(true);
    for (const bad of ['Acme', 'acme_sheets', '-acme', 'acme-', 'acme--sheets', '', 5]) expect(isSlug(bad)).toBe(false);
  });

  it('builds collision keys, unique ids and truncated slugs', () => {
    expect(nameKey('Acme-Sheets')).toBe(nameKey('ACME sheets'));
    expect(uniqueId('acme', new Set(['acme', 'acme-2']))).toBe('acme-3');
    expect(uniqueId('acme', new Set())).toBe('acme');
    expect(truncateSlug('abc-def-ghi', 8)).toBe('abc-def');
    expect(truncateSlug('abc-def-ghi', 7)).toBe('abc-def');
  });

  it('builds note ids: <date>-<slug>-<rand4>', () => {
    expect(noteId('2026-05-12', 'Acme Sheets: demo', 'a1b2')).toBe('2026-05-12-acme-sheets-demo-a1b2');
    expect(noteId('2026-05-12', '!!!', 'a1b2')).toBe('2026-05-12-note-a1b2');
    const generated = noteId('2026-05-12', 'x'.repeat(300));
    expect(generated).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z0-9]+)+$/);
    expect(generated.length).toBeLessThanOrEqual(120);
  });

  it('draws the random suffix from crypto.getRandomValues', () => {
    let calls = 0;
    const source = { getRandomValues: <T extends ArrayBufferView | null>(array: T): T => { calls += 1; (array as unknown as Uint8Array).set([0, 35, 36, 255, 71, 1, 2, 3]); return array; } };
    // 255 is rejected (keeps the distribution uniform); 36 wraps to 'a', 71 to '9'.
    expect(randomSuffix(4, source)).toBe('a9a9');
    expect(calls).toBe(1);
    expect(randomSuffix(4)).toMatch(/^[a-z0-9]{4}$/);
  });

  it('builds eval-request ids: <product>-<utc stamp>', () => {
    const when = new Date('2026-05-12T08:09:10.987Z');
    expect(utcStamp(when)).toBe('20260512T080910Z');
    expect(evalRequestId('acme-sheets', when)).toBe('acme-sheets-20260512T080910Z');
  });
});

/**
 * The data repository's parser, restated from its rules: first line '---', one JSON object
 * up to the next line that is exactly '---', the rest is the body with leading blank lines removed.
 */
function referenceParse(text: string): { front: unknown; body: string } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') throw new Error('no opening fence');
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
  if (end === -1) throw new Error('no closing fence');
  return { front: JSON.parse(lines.slice(1, end).join('\n')), body: lines.slice(end + 1).join('\n').replace(/^\n+/, '') };
}

describe('note files', () => {
  const front = buildNoteFrontMatter({
    title: ' Trial of "Acme Sheets" --- week 1 ', kind: 'trial', date: '2026-05-12',
    products: [{ id: 'acme-sheets', relevance: 'primary' }], attendees: ['Pat Example, Acme Software'],
    trial: { start: '2026-05-01', end: '', version_tested: ' 5.1 ', outcome: '' },
    findings: ['Line one\n---\nline three'], followUps: ['Ask about SSO'], quotedPrice: '', body: '',
  }, '2026-05-12-trial-of-acme-sheets-week-1-a1b2');

  it('builds front matter with optional parts left out when empty', () => {
    expect(front).toEqual({
      id: '2026-05-12-trial-of-acme-sheets-week-1-a1b2', title: 'Trial of "Acme Sheets" --- week 1', kind: 'trial', date: '2026-05-12',
      products: [{ id: 'acme-sheets', relevance: 'primary' }], attendees: ['Pat Example, Acme Software'],
      trial: { start: '2026-05-01', version_tested: '5.1' },
      findings: ['Line one\n---\nline three'], follow_ups: [{ text: 'Ask about SSO', done: false }], created_by: 'human',
    });
  });

  it('round-trips through its own parser and the reference parser', () => {
    const body = '\n\n## Heading\r\n\r\nText with a rule:\n\n---\n\nand `---` inline.\n\n\n';
    const text = serializeFrontMatter(front, body);
    expect(text.startsWith('---\n{\n')).toBe(true);
    expect(text.endsWith('\n')).toBe(true);
    const expectedBody = '## Heading\n\nText with a rule:\n\n---\n\nand `---` inline.\n';
    expect(parseFrontMatter(text)).toEqual({ front, body: expectedBody });
    expect(referenceParse(text)).toEqual({ front, body: expectedBody });
    // Stable: serialising what was parsed gives the same bytes.
    expect(serializeFrontMatter(parseFrontMatter(text).front, parseFrontMatter(text).body)).toBe(text);
  });

  it('accepts CRLF files and a byte-order mark, rejects malformed ones', () => {
    expect(parseFrontMatter('\uFEFF---\r\n{"id":"x"}\r\n---\r\n\r\nBody\r\n')).toEqual({ front: { id: 'x' }, body: 'Body\n' });
    expect(() => parseFrontMatter('{"id":"x"}')).toThrow(FrontMatterError);
    expect(() => parseFrontMatter('---\n{"id":"x"}\n')).toThrow(/closing/);
    expect(() => parseFrontMatter('---\nid: x\n---\n')).toThrow(/not valid JSON/);
    expect(() => parseFrontMatter('---\n[1]\n---\n')).toThrow(/one JSON object/);
  });

  it('makes excerpts like the index build', () => {
    expect(excerpt('  ## A\n\n b  c ')).toBe('## A b c');
    expect(excerpt('x'.repeat(300))).toHaveLength(280);
  });

  it('splits attendees on commas unless lines or semicolons are used', () => {
    expect(parseAttendees('Pat, Sam ,')).toEqual(['Pat', 'Sam']);
    expect(parseAttendees('Pat Example, Acme Software\nSam Sample, Globex Labs')).toEqual(['Pat Example, Acme Software', 'Sam Sample, Globex Labs']);
    expect(parseAttendees('Pat Example, Acme; Sam')).toEqual(['Pat Example, Acme', 'Sam']);
    expect(parseAttendees('  ')).toEqual([]);
  });
});

describe('product filters', () => {
  const products = demoIndex.products;
  const names = (list: { name: string }[]) => list.map(p => p.name);
  const f = (patch: Partial<typeof DEFAULT_FILTERS>) => ({ ...DEFAULT_FILTERS, ...patch });

  it('searches name, aliases, previous names and vendor', () => {
    expect(names(filterProducts(products, f({ q: 'grid' })))).toEqual(['Globex Grid']);
    expect(names(filterProducts(products, f({ q: 'sheets pro' })))).toEqual(['Acme Sheets']);
    expect(names(filterProducts(products, f({ q: 'lumen classic' })))).toEqual(['Initech Lumen']);
    expect(names(filterProducts(products, f({ q: 'INITECH' }))).sort()).toEqual(['Initech Lumen', 'Initech Tabulate']);
    expect(names(filterProducts(products, f({ q: 'acmesheets' }))).sort()).toEqual(['Acme Sheets', 'Acme Sheets Connector']);
    expect(filterProducts(products, f({ q: 'zzz' }))).toEqual([]);
  });

  it('filters by type, subtype, statuses, vendor, platform and flags', () => {
    expect(names(filterProducts(products, f({ type: 'rendering' }))).sort()).toEqual(['Globex Render', 'Initech Lumen']);
    expect(names(filterProducts(products, f({ subtype: 'sheet-addin' })))).toEqual(['Acme Sheets Connector']);
    expect(names(filterProducts(products, f({ statuses: ['approved', 'standard'] }))).sort()).toEqual(['Acme Sheets', 'Acme Sheets Connector']);
    expect(filterProducts(products, f({ vendor: 'globex-labs' }))).toHaveLength(2);
    expect(names(filterProducts(products, f({ platform: 'web' }))).sort()).toEqual(['Acme Sheets', 'Globex Grid']);
    expect(names(filterProducts(products, f({ needsReview: true })))).toEqual(['Initech Tabulate']);
    expect(names(filterProducts(products, f({ hasDossier: true }))).sort()).toEqual(['Acme Sheets', 'Globex Grid']);
    expect(names(filterProducts(products, f({ type: 'sheets', hasDossier: true, statuses: ['evaluating'] })))).toEqual(['Globex Grid']);
  });

  it('sorts by name, status order of the taxonomy, and last update', () => {
    expect(names(sortProducts(products, 'name', demoTaxonomy))[0]).toBe('Acme Pixel Queue');
    const byStatus = sortProducts(products, 'status', demoTaxonomy).map(p => p.status);
    expect(byStatus).toEqual(['discovered', 'discovered', 'evaluating', 'approved', 'standard', 'rejected', 'retired']);
    expect(names(sortProducts(products, 'updated', demoTaxonomy)).slice(0, 2)).toEqual(['Acme Pixel Queue', 'Globex Grid']);
  });

  it('groups by type in taxonomy order', () => {
    const groups = groupByType(sortProducts(products, 'name', demoTaxonomy), demoTaxonomy);
    expect(groups.map(g => [g.label, g.products.length])).toEqual([['Sheets', 4], ['Rendering', 2], ['Unclassified', 1]]);
  });

  it('round-trips filter state through the query string', () => {
    const filters = f({ q: 'acme sheets', type: 'sheets', subtype: 'sheet-editor', statuses: ['approved', 'standard'], vendor: 'acme-software', platform: 'web', needsReview: true, hasDossier: true, sort: 'updated', grouped: true });
    const query = serializeFilters(filters).toString();
    expect(parseFilters(new URLSearchParams(query))).toEqual(filters);
    expect(serializeFilters(DEFAULT_FILTERS).toString()).toBe('');
    expect(parseFilters(new URLSearchParams('sort=bogus')).sort).toBe('name');
  });

  it('finds near-duplicates by name, alias, typo and URL', () => {
    expect(names(findNearDuplicates(products, 'acme sheets'))).toContain('Acme Sheets');
    expect(names(findNearDuplicates(products, 'Acme-Sheets Pro'))).toContain('Acme Sheets');
    expect(names(findNearDuplicates(products, 'Globex Gird'))).toEqual([]);
    expect(names(findNearDuplicates(products, 'Globex Grids'))).toEqual(['Globex Grid']);
    expect(names(findNearDuplicates(products, 'Something Else', 'https://www.globex.example/grid/'))).toEqual(['Globex Grid']);
    expect(findNearDuplicates(products, 'Hooli Sketch', 'https://hooli.example')).toEqual([]);
    expect(findNearDuplicates(products, '')).toEqual([]);
  });
});

describe('compare rows', () => {
  const pick = (...ids: string[]) => ids.map(id => demoIndex.products.find(p => p.id === id)).filter(p => p !== undefined);
  const selected = pick('acme-sheets', 'globex-grid', 'initech-tabulate');
  const rows = deriveCompareRows({
    products: selected, dossiers: { ...demoDossiers, 'initech-tabulate': null }, form: demoIndex.form, taxonomy: demoTaxonomy,
    comparison: demoIndex.comparisons[0] ?? null,
  });
  const row = (key: string) => rows.find(r => r.key === key);

  it('starts with product facts, then comparable form fields, then set rows', () => {
    expect(rows.map(r => r.key)).toEqual([
      'fact:status', 'fact:vendor', 'fact:license', 'fact:cost', 'fact:platforms', 'fact:versions',
      'field:func.summary', 'field:func.formats', 'field:run.os', 'field:run.offline', 'field:cost.list_price',
      'set:0', 'set:1',
    ]);
    expect(row('fact:status')?.cells['acme-sheets']?.text).toBe('Approved');
    expect(row('fact:cost')?.cells['acme-sheets']).toMatchObject({ text: 'USD 120 seat year', note: 'as of 2026-03-02' });
    expect(row('field:func.summary')?.group).toBe('Function summary');
  });

  it('takes field cells from each dossier with state and sources', () => {
    const formats = row('field:func.formats');
    expect(formats?.cells['acme-sheets']).toMatchObject({ text: 'csv; xlsx', state: 'verified' });
    expect(formats?.cells['acme-sheets']?.sources).toEqual([{ label: 'Documentation', url: 'https://acme.example/docs', quote: 'Open and save .csv and .xlsx files on Windows and macOS.' }]);
    expect(formats?.cells['globex-grid']).toMatchObject({ text: 'csv', state: 'conflicting' });
    expect(formats?.cells['initech-tabulate']).toMatchObject({ text: '', state: 'not-researched', note: 'No dossier' });
    expect(row('field:run.offline')?.cells['globex-grid']).toMatchObject({ text: '', state: 'not-researched' });
    expect(row('field:cost.list_price')?.cells['globex-grid']?.text).toBe('Tier: Team, Amount: 0, Currency: USD, Period: year');
  });

  it('resolves comparison-set sources: claim reference, URL, note id', () => {
    const csv = row('set:1');
    expect(csv?.label).toBe('Reads csv');
    expect(csv?.group).toBe('Files');
    expect(csv?.cells['acme-sheets']?.sources[0]).toMatchObject({ label: 'Documentation', url: 'https://acme.example/docs' });
    expect(csv?.cells['globex-grid']?.sources).toEqual([{ label: 'https://reviews.example/globex-grid', url: 'https://reviews.example/globex-grid' }]);
    expect(row('set:0')?.cells['acme-sheets']?.sources).toEqual([{ label: '2026-03-02-acme-sheets-demo-a1b2', url: null }]);
    expect(row('set:0')?.cells['acme-sheets']?.text).toBe('Yes');
  });

  it('marks differing rows and filters to them', () => {
    expect(csvDiffers('set:1')).toBe(false);
    expect(csvDiffers('set:0')).toBe(true);
    expect(csvDiffers('fact:vendor')).toBe(true);
    const same = deriveCompareRows({ products: pick('acme-sheets', 'acme-sheets-connector'), dossiers: {}, form: null, taxonomy: demoTaxonomy });
    expect(same.find(r => r.key === 'fact:vendor')?.differs).toBe(false);
    expect(same.find(r => r.key === 'fact:license')?.differs).toBe(false);
    expect(onlyDifferences(same).map(r => r.key)).toEqual(['fact:status', 'fact:cost', 'fact:platforms', 'fact:versions']);
    function csvDiffers(key: string) { return row(key)?.differs; }
  });

  it('never turns an unsafe source URL into a link', () => {
    const hostile = deriveCompareRows({
      products: pick('acme-sheets', 'globex-grid'), dossiers: {}, form: null, taxonomy: demoTaxonomy,
      comparison: { id: 'x', title: 'X', subtype: 'sheet-editor', status: 'active', products: ['acme-sheets', 'globex-grid'], rows: [{ feature: 'F', cells: { 'acme-sheets': { value: 'a', state: 'verified', source: 'javascript:alert(1)' } } }] },
    });
    expect(hostile.at(-1)?.cells['acme-sheets']?.sources).toEqual([{ label: 'javascript:alert(1)', url: null }]);
    expect(hostile.at(-1)?.cells['globex-grid']).toMatchObject({ text: '', state: 'not-researched' });
  });

  it('offers comparable subtypes first', () => {
    const list = comparableSubtypes(demoIndex.products, demoTaxonomy);
    expect(list.map(s => s.comparable)).toEqual([true, true, true, false, false]);
    expect(list.find(s => s.id === 'sheet-editor')?.count).toBe(3);
  });
});

describe('small helpers', () => {
  it('turns dossier values into text', () => {
    expect(valueToText(null)).toBe('');
    expect(valueToText(true)).toBe('Yes');
    expect(valueToText(['a', 2, null])).toBe('a; 2');
    expect(valueToText({ list_price: 5, empty: '' })).toBe('List price: 5');
  });

  it('counts days to the typed expiry date', () => {
    const now = new Date(2026, 4, 1, 15, 0, 0);
    expect(daysUntil('2026-05-15', now)).toBe(14);
    expect(daysUntil('2026-04-30', now)).toBe(-1);
    expect(daysUntil(undefined, now)).toBeNull();
    expect(daysUntil('soon', now)).toBeNull();
  });
});
