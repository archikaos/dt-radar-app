// Builders for the records the app writes, and the write actions themselves.
// Every action is one atomic commit: it reads the touched files at the current
// head of main, builds the new content, validates it, and commits against what
// it read (see RepoClient.commitFiles for the conflict rule).

import { config, paths } from '../config.ts';
import { ConflictError, describeError, RepoError, ValidationError } from './client.ts';
import type { CommitBase, CommitFile, RepoClient } from './client.ts';
import { excerpt, parseFrontMatter, replaceFrontMatter, serializeFrontMatter, serializeJson } from './frontmatter.ts';
import {
  declinePlanEntry, isOpenEntry, markPlanMerged, mergeProducts, parsePlan, remapMigrationMap, repoFromTexts, serializePlan,
} from './merge.ts';
import type { MergeResult, PlanEntry } from './merge.ts';
import { evalRequestId, noteId, slugify, truncateSlug, uniqueId } from './slug.ts';
import { assignCapture, dismissCapture, REASON_MAX, retractEntry } from './timeline.ts';
import type {
  CaptureFrontMatter, Comparison, ComparisonCell, EvalRequest, IndexProduct, NoteFrontMatter, OpenQuestion, Product, Proposed, ProposedCell, RadarIndex, Relation, Taxonomy,
  UpdatesFile, Vendor,
} from './types.ts';
import {
  subtypeIds, validateCaptureFrontMatter, validateComparison, validateEvalRequest, validateNoteFrontMatter, validateProduct, validateUpdatesFile, validateVendor,
} from './validators.ts';

export interface WriteContext {
  taxonomy: Taxonomy;
  productIds: ReadonlySet<string>;
  vendorIds: ReadonlySet<string>;
}

export interface OverlayNote extends NoteFrontMatter { path: string; excerpt: string; body: string }

/** What a write changed, so the UI can show it before the index is rebuilt. */
export interface WriteResult {
  commitSha: string;
  label: string;
  products: Product[];
  vendors: Vendor[];
  notes: OverlayNote[];
  evalRequests: EvalRequest[];
  /** Comparison sets written; absent in writes recorded by an older version of the app. */
  comparisons?: Comparison[];
  /** Product ids whose files were deleted (merged into another product). */
  removedProducts?: string[];
  /** Comparison set ids whose files were deleted. */
  removedComparisons?: string[];
  /** Removed product id -> kept product id, when the removed product's dossier moved to the kept one. */
  dossierMoves?: Record<string, string>;
  /** Timeline files written (data/updates/<product-id>.json), whole. */
  updates?: UpdatesFile[];
  /** Front matter of capture files written; the text of a capture never changes. */
  captures?: CaptureFrontMatter[];
}

const DERIVED_KEYS = ['type', 'vendor_name', 'relations_in', 'note_ids', 'comparison_ids', 'evaluated_via', 'dossier', 'eval', 'updates', 'capture_ids', 'run_history'] as const;

/** The stored product record, without the fields the index build adds. */
export function toProductRecord(product: IndexProduct | Product): Product {
  const copy: Record<string, unknown> = { ...product };
  for (const key of DERIVED_KEYS) delete copy[key];
  return copy as unknown as Product;
}

function pick(preferred: string, allowed: readonly string[] | undefined): string {
  if (!allowed || allowed.length === 0 || allowed.includes(preferred)) return preferred;
  return allowed[0] as string;
}

// ---------- pure builders ----------

export interface NewProductInput {
  name: string;
  url?: string;
  /** Id of an existing vendor, or '' when `newVendorName` is used. */
  vendorId?: string;
  newVendorName?: string;
  newVendorWebsite?: string;
  triggerNote?: string;
  summary?: string;
  studios?: string[];
  adoption_scope?: string;
}

export function buildProductStub(id: string, name: string, vendorId: string, url: string | undefined, date: string, taxonomy: Taxonomy): Product {
  const statuses = taxonomy.statuses.map(s => s.id);
  const status = pick(config.stub.status, statuses);
  const subtypes = [...subtypeIds(taxonomy)];
  return {
    id,
    name,
    aliases: [],
    previous_names: [],
    vendor: vendorId,
    ...(url ? { website: url } : {}),
    primary_subtype: pick(config.stub.subtype, subtypes),
    secondary_subtypes: [],
    status,
    status_history: [{ date, from: null, to: status, reason: config.stub.reason }],
    host_platforms: [],
    kind: pick(config.stub.kind, taxonomy.enums.kind),
    origin: pick(config.stub.origin, taxonomy.enums.origin),
    host_versions: [],
    license_model: pick(config.stub.licenseModel, taxonomy.enums.license_model),
    offices: [],
    relations: [],
    tags: [],
    created: date,
    created_by: 'human',
  };
}

export function buildEvalRequest(productId: string, name: string, url: string | undefined, triggerNote: string | undefined, when: Date): EvalRequest {
  return {
    id: evalRequestId(productId, when),
    product: productId,
    name,
    ...(url ? { url } : {}),
    ...(triggerNote ? { trigger_note: triggerNote } : {}),
    requested_at: when.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    requested_by: 'human',
  };
}

export interface NoteInput {
  title: string;
  kind: string;
  date: string;
  products: { id: string; relevance: 'primary' | 'mentioned' }[];
  attendees: string[];
  trial?: { start: string; end?: string; version_tested?: string; outcome?: string };
  findings: string[];
  followUps: string[];
  quotedPrice?: string;
  body: string;
}

export function buildNoteFrontMatter(input: NoteInput, id: string): NoteFrontMatter {
  const trial = input.trial && input.trial.start
    ? {
      start: input.trial.start,
      ...(input.trial.end ? { end: input.trial.end } : {}),
      ...(input.trial.version_tested?.trim() ? { version_tested: input.trial.version_tested.trim() } : {}),
      ...(input.trial.outcome?.trim() ? { outcome: input.trial.outcome.trim() } : {}),
    }
    : undefined;
  return {
    id,
    title: input.title.trim(),
    kind: input.kind,
    date: input.date,
    products: input.products,
    attendees: input.attendees,
    ...(trial ? { trial } : {}),
    ...(input.findings.length > 0 ? { findings: input.findings } : {}),
    ...(input.followUps.length > 0 ? { follow_ups: input.followUps.map(text => ({ text, done: false })) } : {}),
    ...(input.quotedPrice?.trim() ? { quoted_price: input.quotedPrice.trim() } : {}),
    created_by: 'human',
  };
}

export function applyStatusChange(product: Product, to: string, reason: string, date: string, ref?: string): Product {
  return {
    ...product,
    status: to,
    status_history: [
      ...product.status_history,
      { date, from: product.status, to, reason: reason.trim(), ...(ref?.trim() ? { ref: ref.trim() } : {}) },
    ],
  };
}

export interface BasicsPatch {
  primary_subtype: string;
  secondary_subtypes: string[];
  vendor: string;
  website: string;
  aliases: string[];
  tags: string[];
  relations: Relation[];
  /** Omitted: unchanged. Empty text, an empty list or '' removes the field. */
  summary?: string;
  studios?: string[];
  adoption_scope?: string;
}

/** Set or remove the optional facets (summary, studios, adoption scope) on a product record. */
export function applyFacets(product: Product, facets: { summary?: string; studios?: string[]; adoption_scope?: string }): Product {
  const next: Product = { ...product };
  if (facets.summary !== undefined) {
    const summary = facets.summary.trim();
    if (summary === '') delete next.summary;
    else next.summary = summary;
  }
  if (facets.studios !== undefined) {
    const studios = [...new Set(facets.studios)];
    if (studios.length === 0) delete next.studios;
    else next.studios = studios;
  }
  if (facets.adoption_scope !== undefined) {
    if (facets.adoption_scope === '') delete next.adoption_scope;
    else next.adoption_scope = facets.adoption_scope;
  }
  return next;
}

export function applyBasics(product: Product, patch: BasicsPatch): Product {
  const next: Product = {
    ...product,
    primary_subtype: patch.primary_subtype,
    secondary_subtypes: patch.secondary_subtypes.filter(id => id !== patch.primary_subtype),
    vendor: patch.vendor,
    aliases: patch.aliases,
    tags: patch.tags,
    relations: patch.relations.map(r => ({ type: r.type, product: r.product, ...(r.note?.trim() ? { note: r.note.trim() } : {}) })),
  };
  const website = patch.website.trim();
  if (website === '') delete next.website;
  else next.website = website;
  return applyFacets(next, {
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.studios !== undefined ? { studios: patch.studios } : {}),
    ...(patch.adoption_scope !== undefined ? { adoption_scope: patch.adoption_scope } : {}),
  });
}

export interface ProposalSelection {
  status: boolean;
  subtype: boolean;
  /** Indexes into proposed.related. */
  related: number[];
  /** Proposed comparison-set cells to apply. Omitted: none. */
  cells?: { set: string; row: string }[];
}

/** Apply the ticked agent proposals to a product. Unknown targets and repeats are skipped. */
export function applyProposals(product: Product, proposed: Proposed, selection: ProposalSelection, date: string, context: WriteContext): Product {
  let next: Product = { ...product };
  if (selection.status && proposed.status && proposed.status !== product.status) {
    next = applyStatusChange(next, proposed.status, config.acceptReason, date);
  }
  if (selection.subtype && proposed.primary_subtype) {
    next.primary_subtype = proposed.primary_subtype;
    next.secondary_subtypes = (proposed.secondary_subtypes ?? next.secondary_subtypes).filter(id => id !== proposed.primary_subtype);
  }
  if (selection.related.length > 0) {
    const relations = [...next.relations];
    for (const i of selection.related) {
      const item = proposed.related?.[i];
      if (!item || item.product === product.id || !context.productIds.has(item.product)) continue;
      if (relations.some(r => r.type === item.type && r.product === item.product)) continue;
      relations.push({ type: item.type, product: item.product, ...(item.note ? { note: item.note } : {}) });
    }
    next.relations = relations;
  }
  return next;
}

// ---------- comparison sets ----------

/** JSON with object keys sorted, to compare records regardless of key order. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map(key => [key, sort((v as Record<string, unknown>)[key])]));
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

const SET_KEYS = ['id', 'title', 'subtype', 'products', 'status', 'rubric', 'scored_by', 'scored_on', 'scenarios', 'rows', 'notes'];
const ROW_KEYS = ['id', 'group', 'feature', 'weight', 'requirement', 'note', 'cells'];
const CELL_KEYS = ['value', 'state', 'source', 'score', 'note', 'promised'];

const trimmed = (text: string | undefined): string | undefined => {
  const value = text?.trim();
  return value ? value : undefined;
};
/** Keys the app does not know are kept (and then reported by the validator). */
function extras(value: object, known: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)));
}

function cleanCell(cell: ComparisonCell): ComparisonCell {
  const source = trimmed(cell.source);
  const note = trimmed(cell.note);
  const ref = trimmed(cell.promised?.ref);
  const expected = trimmed(cell.promised?.expected);
  const promised = cell.promised
    ? { score: cell.promised.score, basis: cell.promised.basis, ...(ref ? { ref } : {}), ...(expected ? { expected } : {}) }
    : undefined;
  return {
    value: typeof cell.value === 'string' ? (cell.value.trim() === '' ? null : cell.value.trim()) : cell.value,
    state: cell.state,
    ...(source ? { source } : {}),
    ...(cell.score !== undefined ? { score: cell.score } : {}),
    ...(note ? { note } : {}),
    ...(promised ? { promised } : {}),
    ...extras(cell, CELL_KEYS),
  };
}

/** The record as stored: text trimmed, empty optional fields dropped, cells in column order. */
export function cleanComparison(set: Comparison): Comparison {
  const scoredBy = trimmed(set.scored_by);
  const scoredOn = trimmed(set.scored_on);
  const notes = trimmed(set.notes);
  return {
    id: set.id,
    title: set.title.trim(),
    subtype: set.subtype,
    products: [...set.products],
    status: set.status,
    ...(set.rubric ? { rubric: set.rubric.map(step => ({ score: step.score, label: step.label.trim() })) } : {}),
    ...(scoredBy ? { scored_by: scoredBy } : {}),
    ...(scoredOn ? { scored_on: scoredOn } : {}),
    ...(set.scenarios && set.scenarios.length > 0 ? { scenarios: set.scenarios.map(s => ({ id: s.id.trim(), title: s.title.trim(), rule: s.rule })) } : {}),
    rows: set.rows.map(row => {
      const id = trimmed(row.id);
      const group = trimmed(row.group);
      const note = trimmed(row.note);
      const cells: Record<string, ComparisonCell> = {};
      // Cells of listed products first, in column order; others are kept so the validator reports them.
      for (const product of set.products) { const cell = row.cells[product]; if (cell) cells[product] = cleanCell(cell); }
      for (const [product, cell] of Object.entries(row.cells)) if (!(product in cells)) cells[product] = cleanCell(cell);
      return {
        ...(id ? { id } : {}),
        ...(group ? { group } : {}),
        feature: row.feature.trim(),
        ...(row.weight !== undefined ? { weight: row.weight } : {}),
        ...(row.requirement ? { requirement: row.requirement } : {}),
        ...(note ? { note } : {}),
        cells,
        ...extras(row, ROW_KEYS),
      };
    }),
    ...(notes ? { notes } : {}),
    ...extras(set, SET_KEYS),
  };
}

export interface CellMerge {
  set: Comparison;
  /** Row ids whose cell was written. */
  applied: string[];
  skipped: { row: string; reason: string }[];
  /** True when the product was appended to the set's products. */
  addedProduct: boolean;
}

/**
 * Write proposed evidence into a comparison set: only value, state and source of
 * rows[id === rowId].cells[productId] change; score, note and promised are kept. A missing cell is
 * created. When the set does not list the product yet and a cell is written, the product is appended
 * to `products`. Rows that no longer exist are skipped.
 */
export function mergeProposedCells(set: Comparison, productId: string, proposals: Record<string, ProposedCell>, rowIds: readonly string[] = Object.keys(proposals)): CellMerge {
  const applied: string[] = [];
  const skipped: CellMerge['skipped'] = [];
  const rows = set.rows.map(row => ({ ...row, cells: { ...row.cells } }));
  for (const rowId of rowIds) {
    const proposal = proposals[rowId];
    const row = rows.find(r => r.id === rowId);
    if (!proposal) { skipped.push({ row: rowId, reason: 'no proposal for this row' }); continue; }
    if (!row) { skipped.push({ row: rowId, reason: 'no row with this id' }); continue; }
    const existing = row.cells[productId];
    if (existing?.score !== undefined && proposal.state === 'not-researched') {
      skipped.push({ row: rowId, reason: 'the cell is scored and the proposal is "not researched"' });
      continue;
    }
    row.cells[productId] = existing
      ? { ...existing, value: proposal.value, state: proposal.state, source: proposal.source }
      : { value: proposal.value, state: proposal.state, source: proposal.source };
    applied.push(rowId);
  }
  if (applied.length === 0) return { set, applied, skipped, addedProduct: false };
  const addedProduct = !set.products.includes(productId);
  return { set: { ...set, products: addedProduct ? [...set.products, productId] : set.products, rows }, applied, skipped, addedProduct };
}

export interface ProposedCellRow {
  set: string;
  row: string;
  setTitle: string;
  feature: string | null;
  cell: ProposedCell;
  /** The cell the set holds now for the product, if any. */
  current: ComparisonCell | null;
  /** True when accepting appends the product to the set's products. */
  addsProduct: boolean;
  usable: boolean;
  reason?: string;
}

/** The proposed comparison cells of a dossier, matched against the sets in the index, for review. */
export function proposedCellRows(proposed: Proposed, productId: string, comparisons: readonly Comparison[]): ProposedCellRow[] {
  const out: ProposedCellRow[] = [];
  for (const [setId, rows] of Object.entries(proposed.comparison_cells ?? {})) {
    const set = comparisons.find(c => c.id === setId);
    for (const [rowId, cell] of Object.entries(rows ?? {})) {
      const row = set?.rows.find(r => r.id === rowId);
      const current = row?.cells[productId] ?? null;
      const base = { set: setId, row: rowId, setTitle: set?.title ?? setId, feature: row?.feature ?? null, cell, current, addsProduct: Boolean(set && !set.products.includes(productId)) };
      if (!set) out.push({ ...base, usable: false, reason: 'the comparison set no longer exists' });
      else if (!row) out.push({ ...base, usable: false, reason: 'no row with this id' });
      else if (current?.score !== undefined && cell.state === 'not-researched') out.push({ ...base, usable: false, reason: 'the cell is scored and the proposal is "not researched"' });
      else out.push({ ...base, usable: true });
    }
  }
  return out;
}

// ---------- reading before a write ----------

interface Prepared { base: CommitBase; texts: Record<string, string | null> }

async function prepare(client: RepoClient, filePaths: string[]): Promise<Prepared> {
  const head = await client.getHead();
  const shas: Record<string, string | null> = {};
  const texts: Record<string, string | null> = {};
  for (const path of filePaths) {
    const file = await client.readFile(path, head.commitSha);
    shas[path] = file?.sha ?? null;
    texts[path] = file?.text ?? null;
  }
  return { base: { commitSha: head.commitSha, shas }, texts };
}

function parseProduct(text: string | null, id: string): Product {
  if (text === null) throw new ValidationError([`product "${id}" is not in the repository`]);
  try {
    return JSON.parse(text) as Product;
  } catch {
    throw new ValidationError([`the stored file for "${id}" is not valid JSON; fix it in the repository first`]);
  }
}

function check(problems: string[]): void {
  if (problems.length > 0) throw new ValidationError(problems);
}

function empty(commitSha: string, label: string): WriteResult {
  return { commitSha, label, products: [], vendors: [], notes: [], evalRequests: [], comparisons: [] };
}

// ---------- actions ----------

export async function changeStatus(
  client: RepoClient, context: WriteContext,
  input: { id: string; to: string; reason: string; ref?: string; date: string },
): Promise<WriteResult> {
  if (input.reason.trim() === '') throw new ValidationError(['a reason is required']);
  const path = paths.product(input.id);
  const prepared = await prepare(client, [path]);
  const current = parseProduct(prepared.texts[path] ?? null, input.id);
  if (current.status === input.to) throw new ValidationError([`the status is already "${input.to}"`]);
  const next = applyStatusChange(current, input.to, input.reason, input.date, input.ref);
  check(validateProduct(next, { taxonomy: context.taxonomy }));
  const label = `Status of ${next.name}: ${current.status} to ${input.to}`;
  const { commitSha } = await client.commitFiles({
    message: `status: ${input.id} ${current.status} -> ${input.to}`,
    files: [{ path, content: serializeJson(next) }],
    base: prepared.base,
  });
  return { ...empty(commitSha, label), products: [next] };
}

export async function editProduct(client: RepoClient, context: WriteContext, id: string, patch: BasicsPatch): Promise<WriteResult> {
  const path = paths.product(id);
  const prepared = await prepare(client, [path]);
  const current = parseProduct(prepared.texts[path] ?? null, id);
  const next = applyBasics(current, patch);
  check(validateProduct(next, { taxonomy: context.taxonomy, vendorIds: context.vendorIds, productIds: context.productIds }));
  const { commitSha } = await client.commitFiles({
    message: `edit: ${id}`,
    files: [{ path, content: serializeJson(next) }],
    base: prepared.base,
  });
  return { ...empty(commitSha, `Edited ${next.name}`), products: [next] };
}

/**
 * Create a comparison set (`original` null) or replace one. A replaced file must still equal
 * `original`, the version the editor started from; otherwise the save is a conflict.
 */
export async function saveComparison(client: RepoClient, context: WriteContext, set: Comparison, original: Comparison | null): Promise<WriteResult> {
  const next = cleanComparison(set);
  if (original && next.id !== original.id) throw new ValidationError(['the id of a comparison set cannot change']);
  check(validateComparison(next, { taxonomy: context.taxonomy, productIds: context.productIds }));
  const path = paths.comparison(next.id);
  const prepared = await prepare(client, [path]);
  const stored = prepared.texts[path] ?? null;
  if (original === null) {
    if (stored !== null) throw new ConflictError(`a comparison set with the id "${next.id}" already exists in the repository. Reload the index and choose another title.`);
  } else {
    if (stored === null) throw new ConflictError('the comparison set is no longer in the repository', [path]);
    let parsed: unknown;
    try { parsed = JSON.parse(stored); } catch { throw new ValidationError([`the stored file for "${next.id}" is not valid JSON; fix it in the repository first`]); }
    if (canonicalJson(parsed) !== canonicalJson(original)) throw new ConflictError('the files changed in the repository', [path]);
    if (canonicalJson(next) === canonicalJson(original)) throw new ValidationError(['nothing was changed']);
  }
  const { commitSha } = await client.commitFiles({
    message: `${original === null ? 'new comparison' : 'comparison'}: ${next.id}`,
    files: [{ path, content: serializeJson(next) }],
    base: prepared.base,
  });
  return { ...empty(commitSha, `${original === null ? 'New comparison set' : 'Edited comparison set'} "${next.title}"`), comparisons: [next] };
}

export async function addNote(client: RepoClient, context: WriteContext, input: NoteInput, id: string = noteId(input.date, input.title)): Promise<WriteResult> {
  const front = buildNoteFrontMatter(input, id);
  check(validateNoteFrontMatter(front, { taxonomy: context.taxonomy, productIds: context.productIds }));
  const path = paths.note(id);
  const content = serializeFrontMatter(front, input.body);
  const prepared = await prepare(client, [path]);
  if (prepared.texts[path] !== null) throw new ConflictError('a note with this id already exists; save again', [path]);
  const { commitSha } = await client.commitFiles({ message: `note: ${id}`, files: [{ path, content }], base: prepared.base });
  return { ...empty(commitSha, `Note "${front.title}"`), notes: [{ ...front, path, excerpt: excerpt(input.body), body: input.body }] };
}

export async function createProduct(
  client: RepoClient, context: WriteContext, input: NewProductInput, now: Date, date: string,
): Promise<WriteResult> {
  const name = input.name.trim();
  const url = input.url?.trim() || undefined;
  const baseId = truncateSlug(slugify(name), 80);
  if (baseId === '') throw new ValidationError(['the name needs at least one letter or digit']);
  const id = uniqueId(baseId, context.productIds);

  let vendorId = input.vendorId ?? '';
  let newVendor: Vendor | null = null;
  if (vendorId === '') {
    const vendorName = input.newVendorName?.trim() ?? '';
    vendorId = truncateSlug(slugify(vendorName), 80);
    if (vendorId === '') throw new ValidationError(['choose a vendor or enter a vendor name']);
    if (!context.vendorIds.has(vendorId)) {
      const website = input.newVendorWebsite?.trim();
      newVendor = { id: vendorId, name: vendorName, ...(website ? { website } : {}) };
    }
  }

  const product = applyFacets(buildProductStub(id, name, vendorId, url, date, context.taxonomy), {
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    ...(input.studios !== undefined ? { studios: input.studios } : {}),
    ...(input.adoption_scope !== undefined ? { adoption_scope: input.adoption_scope } : {}),
  });
  const request = buildEvalRequest(id, name, url, input.triggerNote?.trim() || undefined, now);
  const problems = [
    ...validateProduct(product, { taxonomy: context.taxonomy, vendorIds: new Set([...context.vendorIds, vendorId]) }),
    ...(newVendor ? validateVendor(newVendor) : []),
    ...validateEvalRequest(request),
  ];
  check(problems);

  const productPath = paths.product(id);
  const vendorPath = paths.vendor(vendorId);
  const requestPath = paths.evalRequest(request.id);
  const prepared = await prepare(client, [productPath, requestPath, ...(newVendor ? [vendorPath] : [])]);
  if (prepared.texts[productPath] !== null) {
    throw new ConflictError(`a product with the id "${id}" already exists in the repository. Reload the index and check for a duplicate.`);
  }
  const files: CommitFile[] = [{ path: productPath, content: serializeJson(product) }];
  const base: CommitBase = { commitSha: prepared.base.commitSha, shas: { [productPath]: null, [requestPath]: prepared.base.shas[requestPath] ?? null } };
  // The index can lag: when the vendor file appeared in the meantime, keep the stored one.
  if (newVendor && prepared.texts[vendorPath] === null) {
    files.push({ path: vendorPath, content: serializeJson(newVendor) });
    base.shas[vendorPath] = null;
  } else {
    newVendor = null;
  }
  files.push({ path: requestPath, content: serializeJson(request) });

  const { commitSha } = await client.commitFiles({ message: `new product: ${id} (evaluation requested)`, files, base });
  return {
    ...empty(commitSha, `New product ${name}`),
    products: [product],
    vendors: newVendor ? [newVendor] : [],
    evalRequests: [request],
  };
}

/** How a person answers a question in the Review queue. */
export type QuestionAnswer =
  | { kind: 'url'; url: string }
  | { kind: 'not-duplicate'; products: string[] }
  | { kind: 'run-again' };

/**
 * The request that answers a question: written once like every request, it names the request whose
 * run asked (`answers`) and carries the answer. The queue then closes the asked request and runs this
 * one in the lane that asked.
 */
export function buildAnswerRequest(question: OpenQuestion, productName: string, answer: QuestionAnswer, when: Date): EvalRequest {
  const request: EvalRequest = { ...buildEvalRequest(question.product, productName, undefined, undefined, when), answers: question.request_id };
  if (answer.kind === 'url') request.url = answer.url.trim();
  if (answer.kind === 'not-duplicate') request.not_duplicate_of = [...new Set(answer.products)];
  return request;
}

export async function answerQuestion(
  client: RepoClient, context: WriteContext, question: OpenQuestion, productName: string, answer: QuestionAnswer, now: Date,
): Promise<WriteResult> {
  if (!context.productIds.has(question.product)) throw new ValidationError([`the product "${question.product}" is no longer in the index. Reload it.`]);
  if (answer.kind === 'url' && !/^https:\/\/[^\s]+$/i.test(answer.url.trim())) throw new ValidationError(['the start page must be an https address']);
  if (answer.kind === 'not-duplicate' && answer.products.length === 0) throw new ValidationError(['name the product this one is not a duplicate of']);
  const request = buildAnswerRequest(question, productName, answer, now);
  check(validateEvalRequest(request));
  const path = paths.evalRequest(request.id);
  const prepared = await prepare(client, [path]);
  if (prepared.texts[path] !== null) throw new ConflictError('a request with the same id already exists. Wait a second and try again.', [path]);
  const verb = answer.kind === 'url' ? `start page ${request.url}` : answer.kind === 'not-duplicate' ? `not a duplicate of ${request.not_duplicate_of?.join(', ')}` : 'run again';
  const { commitSha } = await client.commitFiles({
    message: `answer: ${question.request_id} (${verb})`,
    files: [{ path, content: serializeJson(request) }],
    base: { commitSha: prepared.base.commitSha, shas: { [path]: null } },
  });
  return { ...empty(commitSha, `Answer for ${productName}`), evalRequests: [request] };
}

export interface AcceptInput {
  branch: string;
  productId: string;
  proposed: Proposed;
  selection: ProposalSelection;
  date: string;
}

export interface AcceptResult {
  write: WriteResult | null;
  /** Set when the merge succeeded but a later step failed; the branch is then kept. */
  warning: string | null;
  /** Proposed comparison cells that were not applied, with the reason. */
  skipped: string[];
}

/** Merge the evaluation branch, apply the ticked proposals in a follow-up commit, delete the branch. */
export async function acceptEvaluation(client: RepoClient, context: WriteContext, input: AcceptInput): Promise<AcceptResult> {
  if (!input.branch.startsWith(config.evalBranchPrefix)) throw new Error('only evaluation branches can be accepted');
  let merge;
  try {
    merge = await client.merge(config.mainBranch, input.branch, `Accept evaluation of ${input.productId} (${input.branch})`);
  } catch (err) {
    if (err instanceof RepoError && err.status === 409) {
      throw new ConflictError(`the branch ${input.branch} conflicts with ${config.mainBranch} and cannot be merged from here. Nothing was written. Merge it by hand in the repository, or reject it and request the evaluation again.`);
    }
    if (err instanceof RepoError && err.status === 404) {
      throw new ConflictError(`the branch ${input.branch} no longer exists. Nothing was written; reload the review queue.`);
    }
    throw err;
  }
  const commitSha = merge.sha ?? (await client.getHead()).commitSha;
  const write: WriteResult = empty(commitSha, `Accepted evaluation of ${input.productId}`);

  // From here on the merge has happened. A failure must not look like "nothing was
  // accepted": it is reported as a warning and the branch is kept.
  try {
    return await afterMerge(client, context, input, write);
  } catch (err) {
    return { write, warning: `The evaluation was merged, but a later step failed: ${describeError(err)} The branch was kept; accept again to retry, or finish by hand.`, skipped: [] };
  }
}

async function afterMerge(client: RepoClient, context: WriteContext, input: AcceptInput, merged: WriteResult): Promise<AcceptResult> {
  let write = merged;
  const skipped: string[] = [];
  const productWanted = input.selection.status || input.selection.subtype || input.selection.related.length > 0;
  const cells = input.selection.cells ?? [];
  if (productWanted || cells.length > 0) {
    const productPath = paths.product(input.productId);
    const setIds = [...new Set(cells.map(cell => cell.set))];
    const prepared = await prepare(client, [...(productWanted ? [productPath] : []), ...setIds.map(paths.comparison)]);
    const files: CommitFile[] = [];
    const products: Product[] = [];
    const comparisons: Comparison[] = [];

    if (productWanted) {
      const current = parseProduct(prepared.texts[productPath] ?? null, input.productId);
      const next = applyProposals(current, input.proposed, input.selection, input.date, context);
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        const problems = validateProduct(next, { taxonomy: context.taxonomy });
        if (problems.length > 0) {
          return { write, warning: `The evaluation was merged, but the proposals were not applied: ${problems.join('; ')}. The branch was kept.`, skipped };
        }
        files.push({ path: productPath, content: serializeJson(next) });
        products.push(next);
      }
    }

    for (const setId of setIds) {
      const rowIds = cells.filter(cell => cell.set === setId).map(cell => cell.row);
      const skip = (reason: string, rows: readonly string[] = rowIds) => { for (const row of rows) skipped.push(`${setId} / ${row}: ${reason}`); };
      const proposals = input.proposed.comparison_cells?.[setId];
      const text = prepared.texts[paths.comparison(setId)] ?? null;
      if (!proposals) { skip('no proposal for this set'); continue; }
      if (text === null) { skip('the comparison set no longer exists'); continue; }
      let current: Comparison;
      try { current = JSON.parse(text) as Comparison; } catch { skip('the stored set is not valid JSON'); continue; }
      if (!Array.isArray(current.rows) || !Array.isArray(current.products)) { skip('the stored set has no rows'); continue; }
      const result = mergeProposedCells(current, input.productId, proposals, rowIds);
      for (const item of result.skipped) skip(item.reason, [item.row]);
      if (result.applied.length === 0) continue;
      // Only problems the merge introduces block it; the stored set may already have others.
      const before = new Set(validateComparison(current, { taxonomy: context.taxonomy }));
      const introduced = validateComparison(result.set, { taxonomy: context.taxonomy }).filter(problem => !before.has(problem));
      if (introduced.length > 0) { skip(`would make the set invalid (${introduced.join('; ')})`, result.applied); continue; }
      files.push({ path: paths.comparison(setId), content: serializeJson(result.set) });
      comparisons.push(result.set);
    }

    if (files.length > 0) {
      const { commitSha } = await client.commitFiles({ message: `accept: apply proposals to ${input.productId}`, files, base: prepared.base });
      write = { ...write, commitSha, products, comparisons };
    }
  }
  try {
    await client.deleteBranch(input.branch);
  } catch (err) {
    return { write, warning: `The evaluation was accepted, but the branch ${input.branch} could not be deleted: ${describeError(err)} Reject it from the review queue to remove it.`, skipped };
  }
  return { write, warning: null, skipped };
}

export async function rejectEvaluation(client: RepoClient, branch: string): Promise<void> {
  if (!branch.startsWith(config.evalBranchPrefix)) throw new Error('only evaluation branches can be deleted');
  await client.deleteBranch(branch);
}

/** Product id named by an evaluation branch: the dossier it changes, else the branch name without its date. */
export function productIdOfBranch(branch: string, changed: string[]): string | null {
  for (const file of changed) {
    const match = /^data\/dossiers\/([a-z0-9-]+)\.json$/.exec(file);
    if (match?.[1]) return match[1];
  }
  const rest = branch.startsWith(config.evalBranchPrefix) ? branch.slice(config.evalBranchPrefix.length) : branch;
  const id = rest.replace(/-(\d{4}-\d{2}-\d{2}|\d{8})(T?\d{4,6}Z?)?(-\d+)?$/, '');
  return id === '' ? null : id;
}

// ---------- merging duplicate products ----------

export interface MergeInput {
  keep: string;
  removes: string[];
  /** New name for the kept product; its old name becomes an alias. */
  name?: string;
  date: string;
  /** 0-based merge-plan entry this merge decides, with the products the caller saw in it. */
  plan?: { index: number; products: string[] };
}

export interface MergePreview extends MergeResult {
  input: MergeInput;
  /** Problems the merge would introduce; a preview with errors cannot be committed. */
  errors: string[];
  files: CommitFile[];
  base: CommitBase;
  /** The written records, parsed back, for the overlay. */
  write: Omit<WriteResult, 'commitSha'>;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** The merge-plan entry the caller acts on, re-read from the stored plan. */
function planEntryAt(plan: PlanEntry[], at: { index: number; products: string[] }): PlanEntry {
  const entry = plan[at.index];
  if (!entry || !sameList(entry.products, at.products)) {
    throw new ConflictError('the merge plan changed in the repository. Reload the list of duplicates.', [paths.mergePlan]);
  }
  if (!isOpenEntry(entry)) {
    throw new ValidationError([`entry ${at.index + 1} is already decided (${entry.decision ?? 'applied'}${entry.kept ? `, kept ${entry.kept}` : ''})`]);
  }
  return entry;
}

/** Problems of a record that its new content has and its old content did not. */
function introduced(before: string[], after: string[]): string[] {
  const had = new Set(before);
  return after.filter(problem => !had.has(problem));
}

/**
 * Read every file a merge touches at the head of main, build the merge and check it. Which files are
 * touched comes from the index (with own pending writes): products with a relation to a removed product,
 * notes, captures and comparison sets that name one, and the timelines of the kept and removed products.
 * Their content is read from the repository, not the index.
 * The result is checked with the app's validators; only problems the merge introduces count.
 */
export async function previewMerge(client: RepoClient, context: WriteContext, index: RadarIndex, input: MergeInput): Promise<MergePreview> {
  const removes = [...new Set(input.removes)];
  const gone = new Set(removes);
  if (input.plan) {
    // The stored plan is checked again below; this catches a plain usage error early.
    if (input.plan.products.length < 2) throw new ValidationError(['this entry names one product; it is not a merge. Edit the record by hand, or decline the entry.']);
    if (!input.plan.products.includes(input.keep)) throw new ValidationError([`${input.keep} is not one of the entry's products (${input.plan.products.join(', ')})`]);
  }

  const productPaths = new Set([input.keep, ...removes].map(paths.product));
  for (const product of index.products) {
    if (product.relations.some(rel => gone.has(rel.product))) productPaths.add(paths.product(product.id));
  }
  const notePaths = index.notes.filter(note => note.products.some(p => gone.has(p.id))).map(note => note.path);
  const setPaths = index.comparisons.filter(set => set.products.some(id => gone.has(id))).map(set => paths.comparison(set.id));
  const dossierPaths = [input.keep, ...removes].map(paths.dossier);
  const capturePaths = index.captures.filter(capture => capture.products.some(id => gone.has(id))).map(capture => capture.path);
  // A timeline file exists only for a product that has updates; a missing one reads as null.
  const updatePaths = [input.keep, ...removes].map(paths.update);
  const prepared = await prepare(client, [...new Set([...productPaths, ...notePaths, ...setPaths, ...dossierPaths, ...capturePaths, ...updatePaths, paths.mergePlan, paths.migrationMap])]);
  const texts = prepared.texts;

  // The plan entry is checked first, as in the CLI: a decided entry is not merged again.
  let plan: PlanEntry[];
  try { plan = parsePlan(texts[paths.mergePlan] ?? null); } catch { throw new ValidationError([`${paths.mergePlan} is not valid JSON; fix it in the repository first`]); }
  if (input.plan) planEntryAt(plan, input.plan);

  // Products that were not read are taken from the index; the merge only needs their vendor.
  const fileTexts: Record<string, string | null> = { ...texts };
  delete fileTexts[paths.mergePlan];
  delete fileTexts[paths.migrationMap];
  for (const product of index.products) {
    const path = paths.product(product.id);
    if (!(path in fileTexts)) fileTexts[path] = serializeJson(toProductRecord(product));
  }
  let result: MergeResult;
  try {
    result = mergeProducts(repoFromTexts(fileTexts), input.keep, removes, input.date, input.name ? { name: input.name } : {});
  } catch (err) {
    throw new ValidationError([(err as Error).message]);
  }
  for (const path of result.changes.keys()) {
    if (!(path in texts)) throw new Error(`the merge would change ${path}, which was not read; reload the index and try again`);
  }

  // Merge plan: entries naming only merged products are now decided.
  const marked = markPlanMerged(plan, input.keep, removes, input.date, input.plan?.index);
  if (marked) {
    result.changes.set(paths.mergePlan, serializePlan(marked.plan));
    result.report.push(...marked.report);
  }
  // Migration map: absent in repositories that were not migrated.
  const mapText = texts[paths.migrationMap] ?? null;
  if (mapText !== null) {
    let remapped;
    try { remapped = remapMigrationMap(mapText, input.keep, removes); } catch { throw new ValidationError([`${paths.migrationMap} is not valid JSON; fix it in the repository first`]); }
    if (remapped) {
      result.changes.set(paths.migrationMap, remapped.text);
      result.report.push(`${remapped.changed} migration map row(s) now map to ${input.keep}`);
    }
  }

  // Check every written record; only problems the merge introduces block it.
  const idsBefore = context.productIds;
  const idsAfter = new Set([...context.productIds].filter(id => !gone.has(id)));
  const errors: string[] = [];
  const write: MergePreview['write'] = {
    label: `Merged ${removes.join(', ')} into ${input.keep}`,
    products: [], vendors: [], notes: [], evalRequests: [], comparisons: [],
    removedProducts: removes, removedComparisons: [], dossierMoves: {}, updates: [], captures: [],
  };
  const old = (path: string) => texts[path] ?? null;
  const parseOld = (path: string): unknown => { const text = old(path); if (text === null) return null; try { return JSON.parse(text); } catch { return null; } };
  for (const [path, content] of result.changes) {
    if (content === null) {
      const comparison = /^data\/comparisons\/([^/]+)\.json$/.exec(path);
      if (comparison?.[1]) write.removedComparisons?.push(comparison[1]);
      continue;
    }
    if (path.startsWith('data/products/')) {
      const next = JSON.parse(content) as Product;
      const before = parseOld(path);
      const productContext = (ids: ReadonlySet<string>) => ({ taxonomy: context.taxonomy, vendorIds: context.vendorIds, productIds: ids });
      const problems = introduced(before === null ? [] : validateProduct(before, productContext(idsBefore)), validateProduct(next, productContext(idsAfter)));
      errors.push(...problems.map(problem => `${path}: ${problem}`));
      write.products.push(next);
    } else if (path.startsWith('data/comparisons/')) {
      const next = JSON.parse(content) as Comparison;
      const before = parseOld(path);
      const problems = introduced(
        before === null ? [] : validateComparison(before, { taxonomy: context.taxonomy, productIds: idsBefore }),
        validateComparison(next, { taxonomy: context.taxonomy, productIds: idsAfter }),
      );
      errors.push(...problems.map(problem => `${path}: ${problem}`));
      write.comparisons?.push(next);
    } else if (path.startsWith('data/notes/')) {
      const next = parseFrontMatter<NoteFrontMatter>(content);
      const beforeText = old(path);
      let before: unknown = null;
      if (beforeText !== null) { try { before = parseFrontMatter(beforeText).front; } catch { before = null; } }
      const problems = introduced(
        before === null ? [] : validateNoteFrontMatter(before, { taxonomy: context.taxonomy, productIds: idsBefore }),
        validateNoteFrontMatter(next.front, { taxonomy: context.taxonomy, productIds: idsAfter }),
      );
      errors.push(...problems.map(problem => `${path}: ${problem}`));
      write.notes.push({ ...next.front, path, excerpt: excerpt(next.body), body: next.body });
    } else if (path.startsWith('data/updates/')) {
      const next = JSON.parse(content) as UpdatesFile;
      const before = parseOld(path);
      const problems = introduced(before === null ? [] : validateUpdatesFile(before, { taxonomy: context.taxonomy }), validateUpdatesFile(next, { taxonomy: context.taxonomy }));
      errors.push(...problems.map(problem => `${path}: ${problem}`));
      write.updates?.push(next);
    } else if (path.startsWith('data/captures/')) {
      const next = parseFrontMatter<CaptureFrontMatter>(content).front;
      const beforeText = old(path);
      let before: unknown = null;
      if (beforeText !== null) { try { before = parseFrontMatter(beforeText).front; } catch { before = null; } }
      const problems = introduced(
        before === null ? [] : validateCaptureFrontMatter(before, { taxonomy: context.taxonomy, productIds: idsBefore }),
        validateCaptureFrontMatter(next, { taxonomy: context.taxonomy, productIds: idsAfter }),
      );
      errors.push(...problems.map(problem => `${path}: ${problem}`));
      write.captures?.push(next);
    } else if (path.startsWith('data/dossiers/')) {
      const from = removes.find(id => result.changes.get(paths.dossier(id)) === null && old(paths.dossier(id)) !== null);
      if (from && path === paths.dossier(input.keep) && old(path) === null) (write.dossierMoves as Record<string, string>)[from] = input.keep;
    }
  }

  const files: CommitFile[] = [...result.changes].map(([path, content]) => ({ path, content }));
  return { ...result, input: { ...input, removes }, errors, files, base: prepared.base, write };
}

/** Commit a previewed merge as one commit. Refuses a preview with errors. */
export async function commitMerge(client: RepoClient, preview: MergePreview): Promise<WriteResult> {
  check(preview.errors);
  const { commitSha } = await client.commitFiles({
    message: `merge ${preview.input.removes.join(', ')} into ${preview.input.keep}`,
    files: preview.files,
    base: preview.base,
  });
  return { ...preview.write, commitSha };
}

/** Read and commit a merge in one step (the merge plan's Apply). */
export async function mergeProductsNow(client: RepoClient, context: WriteContext, index: RadarIndex, input: MergeInput): Promise<{ preview: MergePreview; write: WriteResult | null }> {
  const preview = await previewMerge(client, context, index, input);
  if (preview.errors.length > 0) return { preview, write: null };
  return { preview, write: await commitMerge(client, preview) };
}

/** The stored merge plan at the head of main; an empty list when the file does not exist. */
export async function readMergePlan(client: RepoClient): Promise<{ exists: boolean; entries: PlanEntry[] }> {
  const head = await client.getHead();
  const file = await client.readFile(paths.mergePlan, head.commitSha);
  if (!file) return { exists: false, entries: [] };
  try {
    return { exists: true, entries: parsePlan(file.text) };
  } catch {
    throw new ValidationError([`${paths.mergePlan} is not valid JSON; fix it in the repository first`]);
  }
}

/** Record that the products of a merge-plan entry stay separate. */
export async function declineMerge(client: RepoClient, input: { index: number; products: string[]; reason: string; date: string }): Promise<WriteResult> {
  if (input.reason.trim() === '') throw new ValidationError(['give a reason for keeping the products separate']);
  const prepared = await prepare(client, [paths.mergePlan]);
  if (prepared.texts[paths.mergePlan] === null) throw new ConflictError('the merge plan is no longer in the repository', [paths.mergePlan]);
  let plan: PlanEntry[];
  try { plan = parsePlan(prepared.texts[paths.mergePlan] ?? null); } catch { throw new ValidationError([`${paths.mergePlan} is not valid JSON; fix it in the repository first`]); }
  planEntryAt(plan, input);
  const next = declinePlanEntry(plan, input.index, input.reason, input.date);
  const { commitSha } = await client.commitFiles({
    message: `merge plan: keep ${input.products.join(', ')} separate`,
    files: [{ path: paths.mergePlan, content: serializePlan(next) }],
    base: prepared.base,
  });
  return empty(commitSha, `Kept ${input.products.join(', ')} separate`);
}

// ---------- timelines and captures ----------

/**
 * Mark one timeline entry as retracted. Reads data/updates/<product-id>.json at the head of main and
 * changes only that entry; the entry stays in the file and is no longer shown.
 */
export async function retractUpdate(
  client: RepoClient, context: Pick<WriteContext, 'taxonomy'> | null,
  input: { productId: string; entryId: string; reason: string; date: string },
): Promise<WriteResult> {
  const reason = input.reason.trim();
  if (reason === '') throw new ValidationError(['a reason is required']);
  if (reason.length > REASON_MAX) throw new ValidationError([`the reason must be at most ${REASON_MAX} characters`]);
  const path = paths.update(input.productId);
  const prepared = await prepare(client, [path]);
  const text = prepared.texts[path] ?? null;
  if (text === null) throw new ValidationError([`"${input.productId}" has no timeline file in the repository`]);
  let current: UpdatesFile;
  try { current = JSON.parse(text) as UpdatesFile; } catch { throw new ValidationError([`the stored timeline of "${input.productId}" is not valid JSON; fix it in the repository first`]); }
  if (current === null || typeof current !== 'object' || !Array.isArray(current.entries)) throw new ValidationError([`the stored timeline of "${input.productId}" has no entries`]);
  let next: UpdatesFile;
  try { next = retractEntry(current, input.entryId, reason, input.date); } catch (err) { throw new ValidationError([(err as Error).message]); }
  // Only problems the retraction introduces block it; the stored file may already have others.
  check(introduced(validateUpdatesFile(current, { taxonomy: context?.taxonomy ?? null }), validateUpdatesFile(next, { taxonomy: context?.taxonomy ?? null })));
  const { commitSha } = await client.commitFiles({
    message: `update: retract ${input.productId} ${input.entryId}`,
    files: [{ path, content: serializeJson(next) }],
    base: prepared.base,
  });
  return { ...empty(commitSha, `Retracted ${input.entryId} of ${input.productId}`), updates: [next] };
}

/** Read a capture at the head of main; it must still be one no product was recognised in. */
async function prepareInboxCapture(client: RepoClient, captureId: string, path: string): Promise<{ prepared: Prepared; text: string; front: CaptureFrontMatter }> {
  const prepared = await prepare(client, [path]);
  const text = prepared.texts[path] ?? null;
  if (text === null) throw new ConflictError('the capture is no longer in the repository. Reload the inbox.', [path]);
  let front: CaptureFrontMatter;
  try { front = parseFrontMatter<CaptureFrontMatter>(text).front; } catch (err) { throw new ValidationError([`${path}: ${(err as Error).message}; fix it in the repository first`]); }
  if (front.id !== captureId) throw new ValidationError([`${path} holds the capture "${String(front.id)}", not "${captureId}"`]);
  if (front.triage !== 'unmatched') throw new ConflictError(`the capture is no longer waiting in the inbox (it is now "${String(front.triage)}"). Reload the inbox.`);
  return { prepared, text, front };
}

async function writeCapture(
  client: RepoClient, context: WriteContext | null, captureId: string, path: string,
  change: (front: CaptureFrontMatter) => CaptureFrontMatter, message: string, label: string,
): Promise<WriteResult> {
  const { prepared, text, front } = await prepareInboxCapture(client, captureId, path);
  const next = change(front);
  const captureContext = (ids: boolean) => ({ taxonomy: context?.taxonomy ?? null, ...(ids && context ? { productIds: context.productIds } : {}) });
  // Only problems the change introduces block it; the product ids it sets must exist.
  check(introduced(validateCaptureFrontMatter(front, captureContext(false)), validateCaptureFrontMatter(next, captureContext(true))));
  const { commitSha } = await client.commitFiles({
    message,
    // Only the front matter is rewritten; the text after it is kept byte for byte.
    files: [{ path, content: replaceFrontMatter(text, next) }],
    base: prepared.base,
  });
  return { ...empty(commitSha, label), captures: [next] };
}

/**
 * Assign products to a capture from the inbox: `products` becomes the chosen ids and the capture goes
 * back to "pending", so the workstation reads it again on its next run.
 */
export async function assignCaptureProducts(
  client: RepoClient, context: WriteContext, input: { captureId: string; path?: string; products: string[] },
): Promise<WriteResult> {
  const ids = [...new Set(input.products)];
  if (ids.length === 0) throw new ValidationError(['choose at least one product']);
  const unknown = ids.filter(id => !context.productIds.has(id));
  if (unknown.length > 0) throw new ValidationError(unknown.map(id => `product "${id}" does not exist`));
  return writeCapture(client, context, input.captureId, input.path ?? paths.capture(input.captureId),
    front => assignCapture(front, ids), `capture: assign ${input.captureId}`, `Assigned capture ${input.captureId} to ${ids.join(', ')}`);
}

/** Set a capture from the inbox aside. The file and its text stay in the repository. */
export async function dismissInboxCapture(client: RepoClient, input: { captureId: string; path?: string }): Promise<WriteResult> {
  return writeCapture(client, null, input.captureId, input.path ?? paths.capture(input.captureId),
    dismissCapture, `capture: dismiss ${input.captureId}`, `Dismissed capture ${input.captureId}`);
}
