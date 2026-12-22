import { describe, expect, it } from 'vitest';
import { demoIndex, demoProductRecord, demoTaxonomy } from '../fixtures/demo.ts';
import { isDate, isHttpUrl, validateEvalRequest, validateNoteFrontMatter, validateProduct, validateVendor } from '../src/lib/validators.ts';

const taxonomy = demoTaxonomy;
const productIds = new Set(demoIndex.products.map(p => p.id));
const vendorIds = new Set(demoIndex.vendors.map(v => v.id));
const good = () => structuredClone(demoProductRecord('acme-sheets')) as unknown as Record<string, unknown>;
const check = (value: unknown) => validateProduct(value, { taxonomy, productIds, vendorIds });

describe('product', () => {
  it('accepts every synthetic product record', () => {
    for (const product of demoIndex.products) expect(check(demoProductRecord(product.id))).toEqual([]);
  });

  it('reports missing and unknown properties', () => {
    const product = good();
    delete product.tags;
    product.surprise = 1;
    expect(check(product)).toEqual(['product: missing "tags"', 'product: unknown property "surprise"']);
    expect(check(null)).toEqual(['product: must be an object']);
    // Fields added by the index build are not part of the stored record.
    expect(check(demoIndex.products[0]).some(e => e.includes('unknown property "vendor_name"'))).toBe(true);
  });

  it('checks ids, enums from the taxonomy and foreign keys', () => {
    const errors = check({
      ...good(), id: 'Acme Sheets', vendor: 'nobody', primary_subtype: 'no-such-subtype', secondary_subtypes: ['sheet-editor', 'sheet-editor'],
      host_platforms: ['desktop', 'toaster'], kind: 'hardware', origin: 'gift', license_model: 'rental', offices: ['east'], created_by: 'robot',
      website: 'ftp://acme.example', created: 'yesterday',
    });
    for (const fragment of [
      'id: must be a kebab-case id', 'vendor: vendor "nobody" does not exist', 'primary_subtype: "no-such-subtype" is not a subtype',
      'secondary_subtypes: must not repeat a value', 'host_platforms[1]: is not a known host platform', 'kind: is not a known kind',
      'origin: is not a known origin', 'license_model: is not a known licence model', 'offices[0]: is not a known office',
      'created_by: is not a known creator', 'website: must be an http or https URL', 'created: must be a date or a timestamp',
    ]) expect(errors.some(e => e.includes(fragment)), fragment).toBe(true);
  });

  it('checks the status history chain', () => {
    const product = good();
    expect(check({ ...product, status: 'standard' })).toEqual(['status: must equal the "to" of the last status_history entry']);
    expect(check({ ...product, status_history: [] })).toContain('status_history: needs at least one entry');
    const history = structuredClone(product.status_history) as Record<string, unknown>[];
    (history[0] as Record<string, unknown>).from = 'discovered';
    (history[2] as Record<string, unknown>).from = 'discovered';
    (history[1] as Record<string, unknown>).date = '2026-02-30';
    (history[1] as Record<string, unknown>).reason = '';
    expect(check({ ...product, status_history: history })).toEqual([
      'status_history[1].date: must be a date (yyyy-mm-dd)',
      'status_history[1].reason: must not be empty',
      'status_history[0].from: must be null for the first entry',
      'status_history[2].from: must equal the previous entry\'s "to"',
    ]);
    expect(check({ ...product, status: 'paused', status_history: [{ date: '2026-01-01', from: null, to: 'paused', reason: 'x' }] }))
      .toEqual(['status: is not a known status', 'status_history[0].to: is not a known status']);
  });

  it('checks cost, relations and secondary subtypes', () => {
    const product = good();
    expect(check({ ...product, cost: { amount: -1, currency: 'usd', unit: 'per-hour', as_of: '2026-13-01', extra: 1 } })).toEqual([
      'cost: unknown property "extra"', 'cost.amount: must be a number of 0 or more', 'cost.currency: must be a three-letter currency code',
      'cost.unit: is not a known cost unit', 'cost.as_of: must be a date (yyyy-mm-dd)',
    ]);
    expect(check({ ...product, relations: [{ type: 'rivals', product: 'acme-sheets' }, { type: 'pairs_with', product: 'ghost' }] })).toEqual([
      'relations[0].type: is not a known relation type', 'relations[0].product: a product cannot relate to itself', 'relations[1].product: product "ghost" does not exist',
    ]);
    expect(check({ ...product, secondary_subtypes: ['sheet-editor'] })).toEqual(['secondary_subtypes[0]: must not repeat the primary subtype']);
  });
});

describe('vendor', () => {
  it('accepts a minimal vendor and rejects bad ones', () => {
    expect(validateVendor({ id: 'acme-software', name: 'Acme Software' })).toEqual([]);
    expect(validateVendor({ id: 'acme-software', name: 'Acme Software', website: 'https://acme.example', resellers: ['R1'] })).toEqual([]);
    expect(validateVendor({ id: 'Acme', name: '', website: 'acme.example', color: 'red' })).toEqual([
      'vendor: unknown property "color"', 'id: must be a kebab-case id', 'name: must not be empty', 'website: must be an http or https URL without spaces',
    ]);
  });
});

describe('note front matter', () => {
  const note = () => ({
    id: '2026-05-12-acme-sheets-demo-a1b2', title: 'Acme Sheets demo', kind: 'demo', date: '2026-05-12',
    products: [{ id: 'acme-sheets', relevance: 'primary' }], attendees: ['Pat Example'], created_by: 'human',
  });
  const checkNote = (value: unknown) => validateNoteFrontMatter(value, { taxonomy, productIds });

  it('accepts the synthetic notes and a full note', () => {
    for (const { path: _p, excerpt: _e, ...front } of demoIndex.notes) expect(checkNote(front)).toEqual([]);
    expect(checkNote({
      ...note(), kind: 'trial', trial: { start: '2026-05-01', end: '2026-05-12', version_tested: '5', outcome: 'ok' },
      findings: ['a'], follow_ups: [{ text: 'b', done: false }], quoted_price: 'USD 1', source: { url: 'https://example.com/x' },
    })).toEqual([]);
  });

  it('rejects bad ids, kinds, dates and products', () => {
    expect(checkNote({ ...note(), id: '2026-05-12_demo' })).toEqual(['id: must be <yyyy-mm-dd>-<slug>-<suffix>']);
    expect(checkNote({ ...note(), id: '2026-05-11-acme-sheets-demo-a1b2' })).toEqual(['id: must start with the note date']);
    expect(checkNote({ ...note(), kind: 'sales_pitch' })).toEqual(['kind: is not a known note kind']);
    expect(checkNote({ ...note(), id: '2026-02-31-x-a1b2', date: '2026-02-31' })).toEqual(['date: must be a date (yyyy-mm-dd)']);
    expect(checkNote({ ...note(), products: [] })).toEqual(['products: choose at least one product']);
    expect(checkNote({ ...note(), products: [{ id: 'ghost', relevance: 'main' }, { id: 'ghost', relevance: 'primary' }] })).toEqual([
      'products[0].id: product "ghost" does not exist', 'products[0].relevance: is not a known relevance',
      'products[1].id: product "ghost" does not exist', 'products: lists a product twice',
    ]);
    expect(checkNote({ ...note(), title: '', attendees: [''], extra: true })).toEqual([
      'note: unknown property "extra"', 'title: must not be empty', 'attendees[0]: must not be empty',
    ]);
  });

  it('checks the trial block and follow-ups', () => {
    expect(checkNote({ ...note(), trial: { end: '2026-05-01' } })).toEqual(['trial: missing "start"']);
    expect(checkNote({ ...note(), trial: { start: '2026-05-10', end: '2026-05-01', outcome: '' } })).toEqual([
      'trial.end: must not be before the start', 'trial.outcome: must not be empty',
    ]);
    expect(checkNote({ ...note(), follow_ups: [{ text: 'x' }, { text: '', done: 'no' }] })).toEqual([
      'follow_ups[0]: missing "done"', 'follow_ups[1].text: must not be empty', 'follow_ups[1].done: must be true or false',
    ]);
  });
});

describe('eval request', () => {
  const request = () => ({ id: 'acme-sheets-20260512T080910Z', product: 'acme-sheets', name: 'Acme Sheets', requested_at: '2026-05-12T08:09:10Z', requested_by: 'human' });

  it('accepts a request with and without optional parts', () => {
    expect(validateEvalRequest(request())).toEqual([]);
    expect(validateEvalRequest({ ...request(), url: 'https://acme.example/sheets', trigger_note: '' })).toEqual([]);
  });

  it('rejects a bad id, timestamp, URL and unknown properties', () => {
    expect(validateEvalRequest({ ...request(), id: 'acme-sheets-2026-05-12' })).toEqual(['id: must be <product id>-<yyyymmddThhmmssZ>']);
    expect(validateEvalRequest({ ...request(), id: 'globex-grid-20260512T080910Z' })).toEqual(['id: must start with the product id']);
    expect(validateEvalRequest({ ...request(), requested_at: '2026-05-12' })).toEqual(['requested_at: must be a timestamp']);
    expect(validateEvalRequest({ ...request(), url: 'javascript:alert(1)', priority: 'high' })).toEqual([
      'request: unknown property "priority"', 'url: must be an http or https URL without spaces',
    ]);
    const { requested_by: _r, ...missing } = request();
    expect(validateEvalRequest(missing)).toEqual(['request: missing "requested_by"']);
  });
});

describe('primitives', () => {
  it('validates calendar dates and URLs', () => {
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2026-1-1')).toBe(false);
    expect(isHttpUrl('https://acme.example/a?b=c')).toBe(true);
    expect(isHttpUrl('https://acme.example/a b')).toBe(false);
    expect(isHttpUrl('mailto:pat@acme.example')).toBe(false);
  });
});
