import { describe, expect, it } from 'vitest';
import { demoIndex, demoPendingBranch, demoPendingDossier, demoTaxonomy } from '../fixtures/demo.ts';
import { ConflictError, ValidationError } from '../src/lib/client.ts';
import type { CommitInput, RepoClient } from '../src/lib/client.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { parseFrontMatter } from '../src/lib/frontmatter.ts';
import { loadIndex } from '../src/lib/load.ts';
import { applyOverlay } from '../src/lib/overlay.ts';
import {
  acceptEvaluation, addNote, applyProposals, buildProductStub, changeStatus, createProduct, editProduct, productIdOfBranch, rejectEvaluation, toProductRecord,
} from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';
import type { Product } from '../src/lib/types.ts';
import { validateEvalRequest, validateNoteFrontMatter, validateProduct, validateVendor } from '../src/lib/validators.ts';

const context: WriteContext = {
  taxonomy: demoTaxonomy,
  productIds: new Set(demoIndex.products.map(p => p.id)),
  vendorIds: new Set(demoIndex.vendors.map(v => v.id)),
};

/** Records every commit made through a DemoClient. */
function recording(): { client: RepoClient; commits: CommitInput[] } {
  const client = new DemoClient();
  const commits: CommitInput[] = [];
  const original = client.commitFiles.bind(client);
  client.commitFiles = async input => { commits.push(input); return original(input); };
  return { client, commits };
}

const readProduct = async (client: RepoClient, id: string) => JSON.parse((await client.readFile(`data/products/${id}.json`, 'main'))?.text ?? 'null') as Product;

describe('change status', () => {
  it('re-reads the product, appends history and commits one file', async () => {
    const { client, commits } = recording();
    const result = await changeStatus(client, context, { id: 'globex-grid', to: 'approved', reason: 'Trial passed', date: '2026-05-10', ref: '2026-04-10-globex-grid-trial-c3d4' });
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path)).toEqual(['data/products/globex-grid.json']);
    const stored = await readProduct(client, 'globex-grid');
    expect(stored.status).toBe('approved');
    expect(stored.status_history.at(-1)).toEqual({ date: '2026-05-10', from: 'evaluating', to: 'approved', reason: 'Trial passed', ref: '2026-04-10-globex-grid-trial-c3d4' });
    expect(stored.status_history).toHaveLength(3);
    expect(validateProduct(stored, { taxonomy: demoTaxonomy })).toEqual([]);
    expect(result.products[0]?.status).toBe('approved');
    // Index-only fields never reach the stored record.
    expect(Object.keys(stored)).not.toContain('vendor_name');
  });

  it('requires a reason and a different status', async () => {
    const { client, commits } = recording();
    await expect(changeStatus(client, context, { id: 'globex-grid', to: 'approved', reason: '  ', date: '2026-05-10' })).rejects.toBeInstanceOf(ValidationError);
    await expect(changeStatus(client, context, { id: 'globex-grid', to: 'evaluating', reason: 'x', date: '2026-05-10' })).rejects.toBeInstanceOf(ValidationError);
    await expect(changeStatus(client, context, { id: 'globex-grid', to: 'no-such-status', reason: 'x', date: '2026-05-10' })).rejects.toBeInstanceOf(ValidationError);
    expect(commits).toHaveLength(0);
  });

  it('uses the stored status, not the one in a stale index', async () => {
    const { client } = recording();
    await changeStatus(client, context, { id: 'globex-grid', to: 'approved', reason: 'first', date: '2026-05-10' });
    await changeStatus(client, context, { id: 'globex-grid', to: 'standard', reason: 'second', date: '2026-05-11' });
    const stored = await readProduct(client, 'globex-grid');
    expect(stored.status_history.at(-1)).toMatchObject({ from: 'approved', to: 'standard' });
  });
});

describe('edit product', () => {
  it('changes the basics and keeps every other field', async () => {
    const { client, commits } = recording();
    const before = await readProduct(client, 'acme-sheets');
    await editProduct(client, context, 'acme-sheets', {
      primary_subtype: 'sheet-addin', secondary_subtypes: ['sheet-editor', 'sheet-addin'], vendor: 'globex-labs', website: '',
      aliases: ['Sheets by Acme'], tags: ['tables', 'grid'],
      relations: [{ type: 'pairs_with', product: 'globex-render', note: ' ' }],
    });
    const after = await readProduct(client, 'acme-sheets');
    expect(commits).toHaveLength(1);
    expect(after.primary_subtype).toBe('sheet-addin');
    expect(after.secondary_subtypes).toEqual(['sheet-editor']);
    expect(after.vendor).toBe('globex-labs');
    expect('website' in after).toBe(false);
    expect(after.relations).toEqual([{ type: 'pairs_with', product: 'globex-render' }]);
    expect(after.cost).toEqual(before.cost);
    expect(after.legacy).toEqual(before.legacy);
    expect(after.status_history).toEqual(before.status_history);
  });

  it('rejects a relation to a product that does not exist', async () => {
    const { client } = recording();
    const patch = { ...toProductRecord(demoIndex.products[0] as Product), website: '' };
    await expect(editProduct(client, context, 'acme-sheets', { ...patch, relations: [{ type: 'pairs_with', product: 'nobody' }] })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('add note', () => {
  it('commits one Markdown file with JSON front matter under the year folder', async () => {
    const { client, commits } = recording();
    const result = await addNote(client, context, {
      title: 'Globex Grid: pricing call', kind: 'meeting', date: '2026-05-12',
      products: [{ id: 'globex-grid', relevance: 'primary' }, { id: 'acme-sheets', relevance: 'mentioned' }],
      attendees: ['Pat Example, Globex Labs'], findings: ['Export works'], followUps: ['Ask for a quote'], quotedPrice: ' USD 90 ', body: '## Call\n\nText.\n',
    }, '2026-05-12-globex-grid-pricing-call-ab12');
    expect(commits).toHaveLength(1);
    const file = commits[0]?.files[0];
    expect(file?.path).toBe('data/notes/2026/2026-05-12-globex-grid-pricing-call-ab12.md');
    const parsed = parseFrontMatter(file?.content ?? '');
    expect(validateNoteFrontMatter(parsed.front, { taxonomy: demoTaxonomy, productIds: context.productIds })).toEqual([]);
    expect(parsed.front).toMatchObject({ id: '2026-05-12-globex-grid-pricing-call-ab12', quoted_price: 'USD 90', created_by: 'human', follow_ups: [{ text: 'Ask for a quote', done: false }] });
    expect(parsed.body).toBe('## Call\n\nText.\n');
    expect(result.notes[0]?.excerpt).toBe('## Call Text.');
  });

  it('refuses a note without products or with an unknown kind', async () => {
    const { client, commits } = recording();
    const input = { title: 'T', kind: 'meeting', date: '2026-05-12', products: [], attendees: [], findings: [], followUps: [], body: '' };
    await expect(addNote(client, context, input)).rejects.toBeInstanceOf(ValidationError);
    await expect(addNote(client, context, { ...input, products: [{ id: 'globex-grid', relevance: 'primary' }], kind: 'party' })).rejects.toBeInstanceOf(ValidationError);
    expect(commits).toHaveLength(0);
  });
});

describe('new product', () => {
  it('creates the product stub, a new vendor and an eval request in ONE commit', async () => {
    const { client, commits } = recording();
    const result = await createProduct(client, context, {
      name: 'Hooli Sketch & Trace', url: 'https://hooli.example/sketch', newVendorName: 'Hooli Works', newVendorWebsite: 'https://hooli.example', triggerNote: 'Seen at a conference',
    }, new Date('2026-05-12T08:09:10.123Z'), '2026-05-12');
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path)).toEqual([
      'data/products/hooli-sketch-and-trace.json',
      'data/vendors/hooli-works.json',
      'data/eval-requests/hooli-sketch-and-trace-20260512T080910Z.json',
    ]);
    const [productFile, vendorFile, requestFile] = commits[0]?.files ?? [];
    const product = JSON.parse(productFile?.content ?? '') as Product;
    expect(product).toEqual({
      id: 'hooli-sketch-and-trace', name: 'Hooli Sketch & Trace', aliases: [], previous_names: [], vendor: 'hooli-works',
      website: 'https://hooli.example/sketch', primary_subtype: 'unclassified', secondary_subtypes: [], status: 'discovered',
      status_history: [{ date: '2026-05-12', from: null, to: 'discovered', reason: 'added from the app' }],
      host_platforms: [], kind: 'software', origin: 'commercial', host_versions: [], license_model: 'unknown', offices: [],
      relations: [], tags: [], created: '2026-05-12', created_by: 'human',
    });
    expect(validateProduct(product, { taxonomy: demoTaxonomy })).toEqual([]);
    expect(validateVendor(JSON.parse(vendorFile?.content ?? ''))).toEqual([]);
    const request = JSON.parse(requestFile?.content ?? '');
    expect(validateEvalRequest(request)).toEqual([]);
    expect(request).toEqual({
      id: 'hooli-sketch-and-trace-20260512T080910Z', product: 'hooli-sketch-and-trace', name: 'Hooli Sketch & Trace',
      url: 'https://hooli.example/sketch', trigger_note: 'Seen at a conference', requested_at: '2026-05-12T08:09:10Z', requested_by: 'human',
    });
    expect(productFile?.content?.endsWith('}\n')).toBe(true);
    expect(result.vendors).toHaveLength(1);
  });

  it('reuses an existing vendor and picks a free id', async () => {
    const { client, commits } = recording();
    const result = await createProduct(client, context, { name: 'Acme Sheets', vendorId: 'acme-software' }, new Date('2026-05-12T08:09:10Z'), '2026-05-12');
    expect(commits[0]?.files.map(f => f.path)).toEqual(['data/products/acme-sheets-2.json', 'data/eval-requests/acme-sheets-2-20260512T080910Z.json']);
    expect(result.vendors).toEqual([]);
  });

  it('stops when the product file already exists on the server', async () => {
    const { client } = recording();
    const stale: WriteContext = { ...context, productIds: new Set() };
    await expect(createProduct(client, stale, { name: 'Acme Sheets', vendorId: 'acme-software' }, new Date(), '2026-05-12')).rejects.toBeInstanceOf(ConflictError);
  });

  it('falls back to taxonomy values when the configured defaults are absent', () => {
    const taxonomy = { ...demoTaxonomy, enums: { ...demoTaxonomy.enums, kind: ['service'], license_model: ['free'] } };
    const stub = buildProductStub('x', 'X', 'acme-software', undefined, '2026-01-01', taxonomy);
    expect(stub.kind).toBe('service');
    expect(stub.license_model).toBe('free');
    expect('website' in stub).toBe(false);
  });
});

describe('review', () => {
  it('finds the product of an evaluation branch', () => {
    expect(productIdOfBranch('eval/acme-sheets-2026-05-03', ['data/dossiers/acme-pixel-queue.json'])).toBe('acme-pixel-queue');
    expect(productIdOfBranch('eval/acme-sheets-2026-05-03', [])).toBe('acme-sheets');
    expect(productIdOfBranch('eval/acme-sheets-20260503', [])).toBe('acme-sheets');
    expect(productIdOfBranch('eval/acme-sheets-20260503T101500Z', [])).toBe('acme-sheets');
  });

  it('applies only the ticked proposals', () => {
    const product = toProductRecord(demoIndex.products.find(p => p.id === 'acme-pixel-queue') as Product);
    const none = applyProposals(product, demoPendingDossier.proposed, { status: false, subtype: false, related: [] }, '2026-05-04', context);
    expect(none).toEqual(product);
    const all = applyProposals(product, demoPendingDossier.proposed, { status: true, subtype: true, related: [0] }, '2026-05-04', context);
    expect(all.status).toBe('evaluating');
    expect(all.status_history.at(-1)).toEqual({ date: '2026-05-04', from: 'discovered', to: 'evaluating', reason: 'accepted agent proposal' });
    expect(all.primary_subtype).toBe('render-queue');
    expect(all.relations).toEqual([{ type: 'pairs_with', product: 'globex-render', note: 'Queues jobs for a renderer' }]);
    expect(validateProduct(all, { taxonomy: demoTaxonomy, productIds: context.productIds })).toEqual([]);
  });

  it('accept: merges, applies proposals in a follow-up commit, deletes the branch', async () => {
    const { client, commits } = recording();
    const result = await acceptEvaluation(client, context, {
      branch: demoPendingBranch, productId: 'acme-pixel-queue', proposed: demoPendingDossier.proposed,
      selection: { status: true, subtype: true, related: [0] }, date: '2026-05-04',
    });
    expect(result.warning).toBeNull();
    expect(commits).toHaveLength(1);
    expect(commits[0]?.files.map(f => f.path)).toEqual(['data/products/acme-pixel-queue.json']);
    expect(await client.readFile('data/dossiers/acme-pixel-queue.json', 'main')).not.toBeNull();
    expect((await readProduct(client, 'acme-pixel-queue')).status).toBe('evaluating');
    expect(await client.listBranches('eval/')).toEqual([]);
  });

  it('accept without proposals writes no extra commit', async () => {
    const { client, commits } = recording();
    await acceptEvaluation(client, context, {
      branch: demoPendingBranch, productId: 'acme-pixel-queue', proposed: demoPendingDossier.proposed,
      selection: { status: false, subtype: false, related: [] }, date: '2026-05-04',
    });
    expect(commits).toHaveLength(0);
    expect(await client.listBranches('eval/')).toEqual([]);
  });

  it('reject deletes the branch and writes nothing', async () => {
    const { client, commits } = recording();
    await rejectEvaluation(client, demoPendingBranch);
    expect(commits).toHaveLength(0);
    expect(await client.listBranches('eval/')).toEqual([]);
    expect(await client.readFile('data/dossiers/acme-pixel-queue.json', 'main')).toBeNull();
    await expect(rejectEvaluation(client, 'main')).rejects.toThrow();
  });
});

describe('overlay', () => {
  it('shows own writes on top of the index until it is rebuilt', async () => {
    const { client } = recording();
    const index = await loadIndex(client);
    const status = await changeStatus(client, context, { id: 'globex-grid', to: 'approved', reason: 'ok', date: '2026-05-10' });
    const created = await createProduct(client, context, { name: 'Hooli Sketch', newVendorName: 'Hooli Works' }, new Date('2026-05-12T08:09:10Z'), '2026-05-12');
    const note = await addNote(client, context, {
      title: 'Call', kind: 'meeting', date: '2026-06-01', products: [{ id: 'globex-grid', relevance: 'primary' }], attendees: [], findings: [], followUps: [], body: 'Body text',
    }, '2026-06-01-call-zz99');
    const merged = applyOverlay(index, [status, created, note].map(w => ({ ...w, at: '2026-06-01T00:00:00Z' })));

    expect(merged.products.find(p => p.id === 'globex-grid')?.status).toBe('approved');
    expect(merged.products.find(p => p.id === 'globex-grid')?.dossier).not.toBeNull();
    expect(merged.products.find(p => p.id === 'globex-grid')?.note_ids[0]).toBe('2026-06-01-call-zz99');
    const fresh = merged.products.find(p => p.id === 'hooli-sketch');
    expect(fresh).toMatchObject({ vendor_name: 'Hooli Works', type: 'unclassified', eval: 'queued', dossier: null });
    expect(merged.eval_requests.some(r => r.product === 'hooli-sketch' && r.state === 'queued')).toBe(true);
    expect(merged.notes[0]).toMatchObject({ id: '2026-06-01-call-zz99', excerpt: 'Body text' });
    expect(merged.notes[0]).not.toHaveProperty('body');
    expect(applyOverlay(index, [])).toBe(index);
    // The untouched index object is not mutated.
    expect(index.products.find(p => p.id === 'globex-grid')?.status).toBe('evaluating');
  });
});
