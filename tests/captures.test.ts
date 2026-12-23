import { describe, expect, it } from 'vitest';
import { demoCaptureBodies, demoIndex, demoTaxonomy, demoUpdates } from '../fixtures/demo.ts';
import { isWritablePath } from '../src/config.ts';
import { ConflictError, ValidationError } from '../src/lib/client.ts';
import type { CommitInput, RepoClient } from '../src/lib/client.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { parseFrontMatter, replaceFrontMatter } from '../src/lib/frontmatter.ts';
import { loadIndex, normalizeIndex } from '../src/lib/load.ts';
import { applyOverlay } from '../src/lib/overlay.ts';
import { assignCaptureProducts, dismissInboxCapture, retractUpdate, toProductRecord } from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';
import { inboxOf, newestFirst, retractEntry, timelineOf } from '../src/lib/timeline.ts';
import type { CaptureFrontMatter, IndexProduct, UpdateEntry, UpdatesFile } from '../src/lib/types.ts';
import { validateCaptureFrontMatter, validateProduct, validateUpdatesFile } from '../src/lib/validators.ts';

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

const UPDATES = 'data/updates/acme-sheets.json';
const FILED = 'data/captures/2026/2026-04-20-acme-sheets-4-2-a1b2.md';
const WAITING_ID = '2026-04-28-offline-mode-rumour-e5f6';
const WAITING = `data/captures/2026/${WAITING_ID}.md`;
const read = async (client: RepoClient, path: string) => (await client.readFile(path, 'main'))?.text ?? '';
/** Everything after the closing '---' line, byte for byte. */
const tail = (text: string) => text.slice(text.indexOf('\n---', 3) + 4);

const entry = (id: string, date: string, extra: Partial<UpdateEntry> = {}): UpdateEntry => ({
  id, date, recorded: '2026-05-01', type: 'feature', statement: `Statement ${id}.`, quote: `quote of ${id}`,
  capture: '2026-04-20-acme-sheets-4-2-a1b2', state: 'vendor-claim', ...extra,
});

describe('timeline', () => {
  it('lists entries newest first and breaks a tie on the entry id', () => {
    const entries = [entry('u-001', '2026-02-01'), entry('u-002', '2026-06-01'), entry('u-003', '2026-02-01')];
    expect(newestFirst(entries).map(e => e.id)).toEqual(['u-002', 'u-003', 'u-001']);
    expect(entries.map(e => e.id)).toEqual(['u-001', 'u-002', 'u-003']);
  });

  it('leaves retracted entries out', () => {
    const product = { updates: [
      entry('u-001', '2026-02-01'),
      entry('u-002', '2026-06-01', { retracted: { on: '2026-06-02', reason: 'Wrong product' } }),
      entry('u-003', '2026-03-01', { promised: true }),
    ] };
    expect(timelineOf(product).map(e => e.id)).toEqual(['u-003', 'u-001']);
  });

  it('shows the synthetic timeline in date order, not file order', () => {
    const acme = demoIndex.products.find(p => p.id === 'acme-sheets') as IndexProduct;
    expect(timelineOf(acme).map(e => e.id)).toEqual(['u-002', 'u-003', 'u-001']);
    expect(timelineOf(acme).find(e => e.id === 'u-003')?.promised).toBe(true);
  });

  it('treats a product without updates as an empty timeline', () => {
    expect(timelineOf({} as IndexProduct)).toEqual([]);
    expect(inboxOf({} as typeof demoIndex)).toEqual([]);
  });

  it('puts only captures without a recognised product in the inbox', () => {
    expect(inboxOf(demoIndex).map(c => c.id)).toEqual([WAITING_ID]);
  });

  it('accepts the synthetic records with the validators', () => {
    for (const file of demoUpdates) expect(validateUpdatesFile(file, { taxonomy: demoTaxonomy })).toEqual([]);
    for (const capture of demoIndex.captures) {
      const { path: _path, excerpt: _excerpt, ...front } = capture;
      expect(validateCaptureFrontMatter(front, { taxonomy: demoTaxonomy, productIds: context.productIds })).toEqual([]);
    }
    // Every quote is in the text of its capture, as the data repository requires.
    for (const file of demoUpdates) for (const e of file.entries) expect(demoCaptureBodies[e.capture]).toContain(e.quote);
  });

  it('reports bad timeline and capture records', () => {
    const file = demoUpdates[0] as UpdatesFile;
    const bad = { ...file, entries: [{ ...file.entries[0], id: 'x1', promised: false, retracted: { on: '2026-13-01', reason: '' } }, file.entries[1], file.entries[1]] };
    const problems = validateUpdatesFile(bad).join('\n');
    expect(problems).toContain('entries[0].id: must be u-<number>');
    expect(problems).toContain('entries[0].promised');
    expect(problems).toContain('entries[0].retracted.on');
    expect(problems).toContain('entries[0].retracted.reason');
    expect(problems).toContain('duplicate entry id "u-002"');
    const impact = validateUpdatesFile({ ...file, entries: [{ ...file.entries[0], impact: { checked: '2026-04-20', dossier_version: 0, targets: [{ target: 'Price list', label: 'x', effect: 'improves', was: 'y', extra: 1 }] } }] }).join('\n');
    expect(impact).toContain('impact.dossier_version');
    expect(impact).toContain('targets[0].target');
    expect(impact).toContain('targets[0].effect');
    expect(impact).toContain('unknown property "extra"');
    const { path: _path, excerpt: _excerpt, ...front } = demoIndex.captures[0] as (typeof demoIndex.captures)[number];
    const capture = validateCaptureFrontMatter({ ...front, triage: 'lost', products: ['ghost'], sender_org: 'Pat Example', extra: 1 }, { productIds: context.productIds }).join('\n');
    expect(capture).toContain('triage');
    expect(capture).toContain('product "ghost" does not exist');
    expect(capture).toContain('sender_org');
    expect(capture).toContain('unknown property "extra"');
  });
});

describe('retract an update', () => {
  it('sets retracted on the one entry and changes nothing else, in one commit', async () => {
    const { client, commits } = recording();
    const before = await read(client, UPDATES);
    const result = await retractUpdate(client, context, { productId: 'acme-sheets', entryId: 'u-002', reason: '  The price list was withdrawn  ', date: '2026-05-04' });

    expect(commits).toHaveLength(1);
    expect(commits[0]?.message).toBe('update: retract acme-sheets u-002');
    expect(commits[0]?.files.map(f => f.path)).toEqual([UPDATES]);

    const after = await read(client, UPDATES);
    const was = JSON.parse(before) as UpdatesFile;
    const now = JSON.parse(after) as UpdatesFile;
    expect(now.entries[1]).toEqual({ ...was.entries[1], retracted: { on: '2026-05-04', reason: 'The price list was withdrawn' } });
    expect(now.entries[0]).toEqual(was.entries[0]);
    expect(now.entries[2]).toEqual(was.entries[2]);
    expect(now.id).toBe('acme-sheets');
    // Same format: 2-space JSON and a trailing newline; without the new key the text is the old text.
    expect(after).toBe(`${JSON.stringify(now, null, 2)}\n`);
    const undone = { ...now, entries: now.entries.map(({ retracted: _retracted, ...rest }) => rest) };
    expect(`${JSON.stringify(undone, null, 2)}\n`).toBe(before);
    expect(Object.keys(now.entries[1] ?? {}).at(-1)).toBe('retracted');
    expect(validateUpdatesFile(now, { taxonomy: demoTaxonomy })).toEqual([]);
    expect(result.updates?.[0]?.entries[1]?.retracted?.on).toBe('2026-05-04');
  });

  it('shows the retraction before the index is rebuilt', async () => {
    const { client } = recording();
    const index = await loadIndex(client);
    const result = await retractUpdate(client, context, { productId: 'acme-sheets', entryId: 'u-002', reason: 'Withdrawn', date: '2026-05-04' });
    const shown = applyOverlay(index, [{ ...result, at: '2026-05-04T10:00:00Z' }]).products.find(p => p.id === 'acme-sheets') as IndexProduct;
    expect(shown.updates.map(e => e.id)).toEqual(['u-002', 'u-003', 'u-001']);
    expect(timelineOf(shown).map(e => e.id)).toEqual(['u-003', 'u-001']);
  });

  it('requires a short reason, an existing entry and one that is not retracted yet', async () => {
    const { client, commits } = recording();
    const input = { productId: 'acme-sheets', entryId: 'u-001', date: '2026-05-04' };
    await expect(retractUpdate(client, context, { ...input, reason: ' ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(retractUpdate(client, context, { ...input, reason: 'x'.repeat(201) })).rejects.toBeInstanceOf(ValidationError);
    await expect(retractUpdate(client, context, { ...input, entryId: 'u-009', reason: 'x' })).rejects.toThrow(/no entry "u-009"/);
    await expect(retractUpdate(client, context, { ...input, productId: 'globex-grid', reason: 'x' })).rejects.toThrow(/no timeline file/);
    expect(commits).toHaveLength(0);
    await retractUpdate(client, context, { ...input, reason: 'first' });
    await expect(retractUpdate(client, context, { ...input, reason: 'second' })).rejects.toThrow(/already retracted/);
    expect(commits).toHaveLength(1);
  });

  it('does not change its input', () => {
    const file = demoUpdates[0] as UpdatesFile;
    const copy = JSON.stringify(file);
    const next = retractEntry(file, 'u-001', 'r', '2026-05-04');
    expect(JSON.stringify(file)).toBe(copy);
    expect(next.entries[1]).toBe(file.entries[1]);
  });
});

describe('inbox: assign and dismiss a capture', () => {
  it('assign sets the products and "pending", and keeps the text byte for byte', async () => {
    const { client, commits } = recording();
    const before = await read(client, WAITING);
    const result = await assignCaptureProducts(client, context, { captureId: WAITING_ID, products: ['globex-grid', 'acme-sheets', 'globex-grid'] });

    expect(commits).toHaveLength(1);
    expect(commits[0]?.message).toBe(`capture: assign ${WAITING_ID}`);
    expect(commits[0]?.files.map(f => f.path)).toEqual([WAITING]);

    const after = await read(client, WAITING);
    expect(tail(after)).toBe(tail(before));
    expect(parseFrontMatter(after).body).toBe(demoCaptureBodies[WAITING_ID]);
    const was = parseFrontMatter<CaptureFrontMatter>(before).front;
    const now = parseFrontMatter<CaptureFrontMatter>(after).front;
    expect(now).toEqual({ ...was, products: ['globex-grid', 'acme-sheets'], triage: 'pending' });
    expect(Object.keys(now)).toEqual(Object.keys(was));
    expect(validateCaptureFrontMatter(now, { taxonomy: demoTaxonomy, productIds: context.productIds })).toEqual([]);
    expect(result.captures?.[0]?.triage).toBe('pending');
  });

  it('dismiss sets "dismissed" and keeps products and text', async () => {
    const { client, commits } = recording();
    const before = await read(client, WAITING);
    await dismissInboxCapture(client, { captureId: WAITING_ID });

    expect(commits).toHaveLength(1);
    expect(commits[0]?.message).toBe(`capture: dismiss ${WAITING_ID}`);
    expect(commits[0]?.files.map(f => f.path)).toEqual([WAITING]);
    const after = await read(client, WAITING);
    expect(tail(after)).toBe(tail(before));
    expect(parseFrontMatter<CaptureFrontMatter>(after).front).toEqual({ ...parseFrontMatter<CaptureFrontMatter>(before).front, triage: 'dismissed' });
  });

  it('takes the capture out of the inbox before the index is rebuilt', async () => {
    const { client } = recording();
    const index = await loadIndex(client);
    const assigned = await assignCaptureProducts(client, context, { captureId: WAITING_ID, products: ['globex-grid'] });
    const shown = applyOverlay(index, [{ ...assigned, at: '2026-05-04T10:00:00Z' }]);
    expect(inboxOf(shown)).toEqual([]);
    expect(shown.captures.find(c => c.id === WAITING_ID)).toMatchObject({ triage: 'pending', path: WAITING, products: ['globex-grid'] });
    expect(shown.products.find(p => p.id === 'globex-grid')?.capture_ids).toEqual([WAITING_ID]);
    expect(shown.products.find(p => p.id === 'acme-sheets')?.capture_ids).toEqual(['2026-04-20-acme-sheets-4-2-a1b2']);
  });

  it('refuses unknown products, an empty choice and a capture that is not waiting', async () => {
    const { client, commits } = recording();
    await expect(assignCaptureProducts(client, context, { captureId: WAITING_ID, products: [] })).rejects.toBeInstanceOf(ValidationError);
    await expect(assignCaptureProducts(client, context, { captureId: WAITING_ID, products: ['ghost'] })).rejects.toThrow(/"ghost" does not exist/);
    await expect(assignCaptureProducts(client, context, { captureId: '2026-04-20-acme-sheets-4-2-a1b2', products: ['globex-grid'] })).rejects.toBeInstanceOf(ConflictError);
    await expect(dismissInboxCapture(client, { captureId: '2026-01-01-no-such-capture-zzzz' })).rejects.toBeInstanceOf(ConflictError);
    expect(commits).toHaveLength(0);
    expect(await read(client, FILED)).toContain('"triage": "filed"');
    // Once assigned it is no longer in the inbox, so it cannot be dismissed from there.
    await assignCaptureProducts(client, context, { captureId: WAITING_ID, products: ['globex-grid'] });
    await expect(dismissInboxCapture(client, { captureId: WAITING_ID })).rejects.toBeInstanceOf(ConflictError);
    expect(commits).toHaveLength(1);
  });

  it('replaces front matter without touching the rest of the file', () => {
    const body = '\r\n\r\nFirst line  \r\n\r\n---\r\nafter a rule\t\r\n\r\n\r\n';
    const text = `---\r\n{\r\n  "a": 1\r\n}\r\n---${body}`;
    const next = replaceFrontMatter(text, { a: 2, b: ['x'] });
    expect(next).toBe(`---\n{\n  "a": 2,\n  "b": [\n    "x"\n  ]\n}\n---${body.slice(1)}`);
    expect(next.endsWith(body.slice(1))).toBe(true);
    expect(parseFrontMatter(next).front).toEqual({ a: 2, b: ['x'] });
    expect(replaceFrontMatter('---\n{}\n---', { a: 1 })).toBe('---\n{\n  "a": 1\n}\n---');
    expect(() => replaceFrontMatter('no fence\n', {})).toThrow(/first line/);
    expect(() => replaceFrontMatter('---\n{}\n', {})).toThrow(/closing/);
  });
});

describe('write paths for timelines and captures', () => {
  it('accepts a timeline file and a capture file in its year folder', () => {
    expect(isWritablePath('data/updates/acme-sheets.json')).toBe(true);
    expect(isWritablePath('data/updates/globex.json')).toBe(true);
    expect(isWritablePath(FILED)).toBe(true);
    expect(isWritablePath(WAITING)).toBe(true);
  });

  it('rejects their neighbours', () => {
    for (const path of [
      'data/updates/../x',
      'data/updates/../products/acme-sheets.json',
      'data/updates/acme-sheets.md',
      'data/updates/Acme.json',
      'data/updates/acme_sheets.json',
      'data/updates/sub/acme-sheets.json',
      'data/updates/.json',
      'data/updates/',
      'data/updates/acme-sheets.json/x',
      'data/captures/x.md',
      'data/captures/2026-04-20-acme-sheets-4-2-a1b2.md',
      'data/captures/2026/x.md',
      'data/captures/2025/2026-04-20-acme-sheets-4-2-a1b2.md',
      'data/captures/2026/2026-04-20-acme-sheets-4-2-a1b2.json',
      'data/captures/2026/sub/2026-04-20-acme-sheets-4-2-a1b2.md',
      'data/captures/2026/../2026/2026-04-20-acme-sheets-4-2-a1b2.md',
      'data/captures/2026/2026-04-20-Acme.md',
      'data//captures/2026/2026-04-20-acme-sheets-4-2-a1b2.md',
      'data\\captures\\2026\\2026-04-20-acme-sheets-4-2-a1b2.md',
      'updates/acme-sheets.json',
      '.github/workflows/x.yml',
    ]) expect(isWritablePath(path), path).toBe(false);
  });

  it('keeps the paths the other writes use', () => {
    for (const path of [
      'data/products/acme-sheets.json', 'data/vendors/acme-software.json', 'data/notes/2026/2026-03-02-acme-sheets-demo-a1b2.md',
      'data/comparisons/sheet-editors.json', 'data/eval-requests/acme-sheets-20260301T120000Z.json', 'data/dossiers/acme-sheets.json',
      'migration/merge-plan.json', 'migration/source-map.json',
    ]) expect(isWritablePath(path), path).toBe(true);
    expect(isWritablePath('migration/raw/x.json')).toBe(false);
  });
});

describe('an index built before timelines and captures existed', () => {
  const { captures: _captures, ...rest } = demoIndex;
  const old = { ...rest, products: demoIndex.products.map(({ updates: _updates, capture_ids: _ids, ...product }) => product) };

  it('loads with empty timelines and an empty inbox', () => {
    const index = normalizeIndex(JSON.parse(JSON.stringify(old)));
    expect(index.captures).toEqual([]);
    expect(index.products).toHaveLength(demoIndex.products.length);
    for (const product of index.products) {
      expect(product.updates).toEqual([]);
      expect(product.capture_ids).toEqual([]);
      expect(timelineOf(product)).toEqual([]);
    }
    expect(inboxOf(index)).toEqual([]);
    expect(applyOverlay(index, []).captures).toEqual([]);
  });

  it('loads the new fields when they are present, and drops malformed ones', () => {
    const index = normalizeIndex(JSON.parse(JSON.stringify(demoIndex)));
    expect(index.captures.map(c => c.id)).toEqual(demoIndex.captures.map(c => c.id));
    expect(index.products.find(p => p.id === 'acme-sheets')?.updates).toHaveLength(3);
    const odd = normalizeIndex({ ...JSON.parse(JSON.stringify(old)), captures: [null, 'x', { id: '2026-01-02-odd-one-aaaa' }], products: [{ id: 'p', updates: 'no', capture_ids: [1, 'a'] }] });
    expect(odd.captures).toEqual([expect.objectContaining({ id: '2026-01-02-odd-one-aaaa', subject: '2026-01-02-odd-one-aaaa', products: [], path: 'data/captures/2026/2026-01-02-odd-one-aaaa.md' })]);
    expect(odd.products[0]?.updates).toEqual([]);
    expect(odd.products[0]?.capture_ids).toEqual(['a']);
  });

  it('never writes the index-only fields into a product record', () => {
    const acme = demoIndex.products.find(p => p.id === 'acme-sheets') as IndexProduct;
    const record = toProductRecord(acme);
    expect(Object.keys(record)).not.toContain('updates');
    expect(Object.keys(record)).not.toContain('capture_ids');
    expect(validateProduct(record, { taxonomy: demoTaxonomy })).toEqual([]);
  });
});
