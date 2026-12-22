// Merge duplicate product records into one: a port of the data repository's merge script, working on
// file contents. Pure: takes the parsed files and returns the file changes (repo-relative path -> new
// content, or null to delete) plus a report and a list of points to check. The write action that reads
// the files and commits the result is mergeProducts in records.ts (previewMerge / commitMerge).
//
// Ids never change, so a merge keeps one record (the "kept" product) and removes the others. Everything
// that pointed at a removed product is pointed at the kept one: relations on other products, note front
// matter, capture front matter, timelines, comparison-set columns and claim references. The removed records are kept inside the kept
// product's legacy.merged_from, so nothing about them is lost and old eval requests still resolve.

import { parseFrontMatter, replaceFrontMatter, serializeFrontMatter } from './frontmatter.ts';
import { nameKey } from './slug.ts';
import type { CaptureFrontMatter, Comparison, ComparisonCell, NoteFrontMatter, Product, Relation, UpdateEntry, UpdatesFile } from './types.ts';

export interface RecordFile<T> { path: string; stem: string; data: T }
export interface NoteFile extends RecordFile<NoteFrontMatter> { body: string }
/** A capture with the whole file text, so its front matter can be replaced without touching the text. */
export interface CaptureFile extends RecordFile<CaptureFrontMatter> { text: string }
/** A dossier as stored; only the id, version, date and proposed cells are read. */
export type DossierRecord = Record<string, unknown> & { dossier_version?: number; generated_at?: string };

/** The files a merge reads. Products the merge does not touch are still needed for the vendor check. */
export interface MergeRepo {
  products: RecordFile<Product>[];
  notes: NoteFile[];
  comparisons: RecordFile<Comparison>[];
  dossiers: RecordFile<DossierRecord>[];
  captures: CaptureFile[];
  updates: RecordFile<UpdatesFile>[];
}

export interface MergedRecord {
  id: string;
  name: string;
  merged_on: string;
  status: string;
  status_history: Product['status_history'];
  vendor: string;
  primary_subtype: string;
  website?: string;
  cost?: Product['cost'];
  legacy?: Record<string, unknown>;
  /** Dossier of the removed product when the kept product had its own: version and date, for the record. */
  dossier?: { dossier_version?: number; generated_at?: string };
}

export interface MergeResult {
  /** Repo-relative path -> new file content, or null to delete the file. */
  changes: Map<string, string | null>;
  /** What was done, one line each. */
  report: string[];
  /** Points a person should check after the merge. */
  review: string[];
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const stemOf = (path: string) => (path.split('/').pop() ?? path).replace(/\.(json|md)$/, '');

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const union = (a: string[] | undefined, b: string[] | undefined): string[] => [...new Set([...(a ?? []), ...(b ?? [])])];

/** Names of `others` that are not already a name of `product`, by name key. */
function newNames(product: Product, others: string[]): string[] {
  const have = new Set([product.name, ...product.aliases, ...product.previous_names].map(nameKey));
  const out: string[] = [];
  for (const name of others) {
    const key = nameKey(name);
    if (key === '' || have.has(key)) continue;
    have.add(key);
    out.push(name);
  }
  return out;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mergeProducts(repo: MergeRepo, keepId: string, removeIds: string[], today: string, options: { name?: string } = {}): MergeResult {
  const changes = new Map<string, string | null>();
  const report: string[] = [];
  const review: string[] = [];
  const productFile = (id: string) => repo.products.find(p => p.stem === id);
  const keepFile = productFile(keepId);
  if (!keepFile) throw new Error(`product "${keepId}" not found in data/products`);
  const removes = [...new Set(removeIds)];
  if (removes.length === 0) throw new Error('name at least one product to merge into the kept one');
  if (removes.includes(keepId)) throw new Error(`"${keepId}" is both kept and removed`);
  const removedFiles = removes.map(id => {
    const file = productFile(id);
    if (!file) throw new Error(`product "${id}" not found in data/products`);
    return file;
  });
  const gone = new Set(removes);
  const target = (id: string) => (gone.has(id) ? keepId : id);

  // --- the kept product ---------------------------------------------------
  const keep: Product = JSON.parse(JSON.stringify(keepFile.data)) as Product;
  const mergedFrom: MergedRecord[] = [];
  const newName = options.name?.trim();
  if (newName && newName !== keep.name) {
    const old = keep.name;
    keep.name = newName;
    keep.aliases = keep.aliases.filter(a => nameKey(a) !== nameKey(newName));
    if (!keep.aliases.some(a => nameKey(a) === nameKey(old))) keep.aliases.unshift(old);
    report.push(`${keepId} renamed "${old}" -> "${newName}" (old name kept as an alias)`);
  }
  for (const { data: r } of removedFiles) {
    const aliases = newNames(keep, [r.name, ...r.aliases]);
    keep.aliases.push(...aliases);
    keep.previous_names = union(keep.previous_names, newNames(keep, r.previous_names));
    if (r.vendor !== keep.vendor) review.push(`${r.id} had vendor "${r.vendor}"; kept "${keep.vendor}".`);
    if (r.primary_subtype !== keep.primary_subtype && r.primary_subtype !== 'unclassified') {
      if (keep.primary_subtype === 'unclassified') {
        keep.primary_subtype = r.primary_subtype;
        report.push(`subtype taken from ${r.id}: ${r.primary_subtype}`);
      } else {
        keep.secondary_subtypes = union(keep.secondary_subtypes, [r.primary_subtype]);
        review.push(`${r.id} had subtype "${r.primary_subtype}"; added as a secondary subtype of ${keepId}. Remove it if it does not apply.`);
      }
    }
    keep.secondary_subtypes = union(keep.secondary_subtypes, r.secondary_subtypes).filter(s => s !== keep.primary_subtype);
    if (r.status !== keep.status) review.push(`${r.id} had status "${r.status}"; ${keepId} keeps "${keep.status}". Its history is kept in legacy.merged_from.`);
    if (!keep.website && r.website) keep.website = r.website;
    keep.host_platforms = union(keep.host_platforms, r.host_platforms);
    keep.host_versions = union(keep.host_versions, r.host_versions).sort();
    keep.offices = union(keep.offices, r.offices);
    keep.tags = union(keep.tags, r.tags);
    if (r.studios || keep.studios) keep.studios = union(keep.studios, r.studios);
    if (r.modalities) {
      keep.modalities = keep.modalities
        ? { input: union(keep.modalities.input, r.modalities.input), output: union(keep.modalities.output, r.modalities.output) }
        : r.modalities;
    }
    if (!keep.cost && r.cost) keep.cost = r.cost;
    else if (keep.cost && r.cost && JSON.stringify(keep.cost) !== JSON.stringify(r.cost)) {
      review.push(`${r.id} recorded a different cost (${r.cost.amount} ${r.cost.currency} ${r.cost.unit}, ${r.cost.as_of}); ${keepId} keeps its own. Both are in the record.`);
    }
    if (!keep.internal_owner && r.internal_owner) keep.internal_owner = r.internal_owner;
    if (!keep.summary && r.summary) keep.summary = r.summary;
    if (!keep.adoption_scope && r.adoption_scope) keep.adoption_scope = r.adoption_scope;
    for (const field of ['kind', 'origin', 'license_model'] as const) {
      if (r[field] !== keep[field] && r[field] !== 'unknown') review.push(`${r.id} had ${field} "${r[field]}"; ${keepId} keeps "${keep[field]}".`);
    }
    if (keep.license_model === 'unknown' && r.license_model !== 'unknown') keep.license_model = r.license_model;
    keep.needs_review = union(keep.needs_review, r.needs_review);
    if (r.created < keep.created) keep.created = r.created;
    keep.relations.push(...r.relations);
    mergedFrom.push({
      id: r.id, name: r.name, merged_on: today, status: r.status, status_history: r.status_history,
      vendor: r.vendor, primary_subtype: r.primary_subtype,
      ...(r.website ? { website: r.website } : {}),
      ...(r.cost ? { cost: r.cost } : {}),
      ...(r.legacy ? { legacy: r.legacy } : {}),
    });
    report.push(`${r.id} merged into ${keepId}${aliases.length > 0 ? ` (aliases added: ${aliases.join(', ')})` : ''}`);
  }
  keep.relations = uniqueBy(
    keep.relations.map(rel => ({ ...rel, product: target(rel.product) })).filter(rel => rel.product !== keepId),
    rel => `${rel.type}|${rel.product}`,
  );
  if (keep.needs_review && keep.needs_review.length === 0) delete keep.needs_review;
  const legacy = { ...(keep.legacy ?? {}) } as Record<string, unknown>;
  const earlier = Array.isArray(legacy.merged_from) ? (legacy.merged_from as MergedRecord[]) : [];
  legacy.merged_from = [...earlier, ...mergedFrom];
  keep.legacy = legacy;

  // --- dossiers -----------------------------------------------------------
  const dossierOf = (id: string) => repo.dossiers.find(d => d.stem === id);
  const claimRefRename = new Map<string, string>(); // "<removed>#c-001" -> "<kept>#c-001" when the dossier moves
  let keepHasDossier = dossierOf(keepId) !== undefined;
  for (const r of removedFiles) {
    const dossier = dossierOf(r.stem);
    if (!dossier) continue;
    if (!keepHasDossier) {
      // Move it: the id and the claim references that carry the product id change; the evidence does not.
      const moved = JSON.parse(JSON.stringify(dossier.data)) as Record<string, unknown>;
      moved.id = keepId;
      const proposed = moved.proposed as { comparison_cells?: Record<string, Record<string, { source: string }>> } | undefined;
      for (const rows of Object.values(proposed?.comparison_cells ?? {})) {
        for (const cell of Object.values(rows)) cell.source = cell.source.replace(new RegExp(`^${escapeRegExp(r.stem)}#`), `${keepId}#`);
      }
      changes.set(`data/dossiers/${keepId}.json`, json(moved));
      changes.set(dossier.path, null);
      claimRefRename.set(r.stem, keepId);
      keepHasDossier = true;
      report.push(`dossier of ${r.stem} moved to ${keepId} (id changed; evidence unchanged)`);
    } else {
      changes.set(dossier.path, null);
      const record = mergedFrom.find(m => m.id === r.stem);
      if (record) record.dossier = { ...(dossier.data.dossier_version !== undefined ? { dossier_version: dossier.data.dossier_version } : {}), ...(dossier.data.generated_at ? { generated_at: dossier.data.generated_at } : {}) };
      review.push(`${r.stem} had its own dossier; ${keepId}'s dossier is kept and ${r.stem}'s was removed (it stays in git history). Re-run the evaluation of ${keepId} if the removed one held evidence you need.`);
    }
  }
  changes.set(keepFile.path, json(keep));
  for (const r of removedFiles) changes.set(r.path, null);

  // --- other products' relations ------------------------------------------
  for (const { path, data } of repo.products) {
    if (data.id === keepId || gone.has(data.id)) continue;
    if (!data.relations.some(rel => gone.has(rel.product))) continue;
    const relations: Relation[] = uniqueBy(data.relations.map(rel => ({ ...rel, product: target(rel.product) })), rel => `${rel.type}|${rel.product}`);
    changes.set(path, json({ ...data, relations }));
    report.push(`${data.id}: relations now point at ${keepId}`);
  }

  // --- notes --------------------------------------------------------------
  for (const note of repo.notes) {
    if (!note.data.products.some(p => gone.has(p.id))) continue;
    const products: NoteFrontMatter['products'] = [];
    for (const ref of note.data.products) {
      const id = target(ref.id);
      const existing = products.find(p => p.id === id);
      if (existing) {
        if (ref.relevance === 'primary') existing.relevance = 'primary';
      } else {
        products.push({ id, relevance: ref.relevance });
      }
    }
    changes.set(note.path, serializeFrontMatter({ ...note.data, products }, note.body));
    report.push(`note ${note.data.id}: attached to ${keepId}`);
  }

  // --- captures and timelines ----------------------------------------------
  for (const capture of repo.captures) {
    if (!Array.isArray(capture.data.products) || !capture.data.products.some(id => gone.has(id))) continue;
    const products = [...new Set(capture.data.products.map(target))];
    // Front matter only: the text of a capture stays exactly as it was received.
    changes.set(capture.path, replaceFrontMatter(capture.text, { ...capture.data, products }));
    report.push(`capture ${capture.data.id}: filed under ${keepId}`);
  }
  const movedUpdates = repo.updates.filter(u => gone.has(u.stem));
  if (movedUpdates.length > 0) {
    // Entries of the removed products continue the kept timeline's numbering, oldest record first.
    const kept = repo.updates.find(u => u.stem === keepId);
    const entries: UpdateEntry[] = [...(kept?.data.entries ?? [])];
    let next = Math.max(0, ...entries.map(e => Number(/^u-(\d+)$/.exec(e.id)?.[1] ?? 0))) + 1;
    for (const file of movedUpdates) {
      for (const entry of file.data.entries) entries.push({ ...entry, id: `u-${String(next++).padStart(3, '0')}` });
      changes.set(file.path, null);
      report.push(`timeline of ${file.stem}: ${file.data.entries.length} entr${file.data.entries.length === 1 ? 'y' : 'ies'} moved to ${keepId}`);
    }
    changes.set(`data/updates/${keepId}.json`, json({ id: keepId, entries }));
  }

  // --- comparison sets ----------------------------------------------------
  const renameSource = (source: string | undefined): string | undefined => {
    if (!source) return source;
    const m = /^([a-z0-9-]+)#(c-\d+)$/.exec(source);
    if (m && claimRefRename.has(m[1] as string)) return `${claimRefRename.get(m[1] as string)}#${m[2]}`;
    return source;
  };
  for (const { path, data } of repo.comparisons) {
    if (!data.products.some(id => gone.has(id))) continue;
    const set: Comparison = JSON.parse(JSON.stringify(data)) as Comparison;
    set.products = [...new Set(set.products.map(target))];
    for (const row of set.rows) {
      const cells: Record<string, ComparisonCell> = {};
      for (const [id, cell] of Object.entries(row.cells)) {
        const to = target(id);
        const next = { ...cell, ...(cell.source ? { source: renameSource(cell.source) as string } : {}) };
        if (!cells[to]) cells[to] = next;
        else if (id === keepId) {
          review.push(`${set.id}, row "${row.feature}": ${keepId} and ${Object.keys(row.cells).filter(k => gone.has(k)).join(', ')} both had a cell; ${keepId}'s is kept.`);
          cells[to] = next;
        } else {
          review.push(`${set.id}, row "${row.feature}": ${keepId} and ${id} both had a cell; ${keepId}'s is kept.`);
        }
      }
      row.cells = cells;
    }
    if (set.products.length < 2) {
      changes.set(path, null);
      review.push(`comparison ${set.id} compared only products that are now one record; it was removed (it stays in git history).`);
      continue;
    }
    changes.set(path, json(set));
    report.push(`comparison ${set.id}: column ${removes.filter(id => data.products.includes(id)).join(', ')} now ${keepId}`);
  }

  // --- vendors left without products --------------------------------------
  const vendorsInUse = new Set(repo.products.filter(p => !gone.has(p.data.id)).map(p => (p.data.id === keepId ? keep.vendor : p.data.vendor)));
  for (const r of removedFiles) {
    if (!vendorsInUse.has(r.data.vendor)) review.push(`vendor "${r.data.vendor}" no longer has a product; delete data/vendors/${r.data.vendor}.json if it is not needed.`);
  }
  return { changes, report, review: [...new Set(review)] };
}

/** Removed product id -> kept product id, from every product's legacy.merged_from. */
export function mergedIds(products: Product[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of products) {
    const list = p.legacy?.merged_from;
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string') out.set((entry as { id: string }).id, p.id);
    }
  }
  return out;
}

// ---------- building the input from file contents ----------

/** The files of a merge as text, by repo-relative path. Missing files are null or absent. */
export type FileTexts = Record<string, string | null>;

/**
 * Parse file contents into a MergeRepo: data/products/*.json, data/notes/**.md, data/comparisons/*.json,
 * data/dossiers/*.json, data/captures/**.md and data/updates/*.json. Throws with the path when a file cannot be parsed.
 */
export function repoFromTexts(texts: FileTexts): MergeRepo {
  const repo: MergeRepo = { products: [], notes: [], comparisons: [], dossiers: [], captures: [], updates: [] };
  for (const [path, text] of Object.entries(texts)) {
    if (text === null) continue;
    const stem = stemOf(path);
    try {
      if (/^data\/products\/[^/]+\.json$/.test(path)) repo.products.push({ path, stem, data: JSON.parse(text) as Product });
      else if (/^data\/comparisons\/[^/]+\.json$/.test(path)) repo.comparisons.push({ path, stem, data: JSON.parse(text) as Comparison });
      else if (/^data\/dossiers\/[^/]+\.json$/.test(path)) repo.dossiers.push({ path, stem, data: JSON.parse(text) as DossierRecord });
      else if (/^data\/updates\/[^/]+\.json$/.test(path)) {
        const data = JSON.parse(text) as UpdatesFile;
        if (data === null || typeof data !== 'object' || !Array.isArray(data.entries)) throw new Error('it has no list of entries');
        repo.updates.push({ path, stem, data });
      } else if (/^data\/captures\/.+\.md$/.test(path)) repo.captures.push({ path, stem, data: parseFrontMatter<CaptureFrontMatter>(text).front, text });
      else if (/^data\/notes\/.+\.md$/.test(path)) {
        const parsed = parseFrontMatter<NoteFrontMatter>(text);
        repo.notes.push({ path, stem, data: parsed.front, body: parsed.body });
      }
    } catch (err) {
      throw new Error(`${path} could not be read: ${(err as Error).message}`);
    }
  }
  return repo;
}

// ---------- the merge plan (migration/merge-plan.json) ----------

/** Kinds of merge-plan entries that propose a merge; other kinds ask for a review of one record. */
export const MERGE_KINDS: ReadonlySet<string> = new Set(['exact_duplicate', 'office_variant', 'edition', 'near_duplicate']);

export interface PlanEntry {
  kind: string;
  products: string[];
  proposal: string;
  applied: boolean;
  decision?: 'merged' | 'kept-separate';
  decided_on?: string;
  kept?: string;
  reason?: string;
}

export const isOpenEntry = (entry: PlanEntry): boolean => !entry.applied && !entry.decision;
/** "merge" when the entry proposes merging two or more products, else "review". */
export const entryTag = (entry: PlanEntry): 'merge' | 'review' => (MERGE_KINDS.has(entry.kind) && entry.products.length > 1 ? 'merge' : 'review');

export function parsePlan(text: string | null): PlanEntry[] {
  if (text === null) return [];
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('migration/merge-plan.json is not a list');
  return data as PlanEntry[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Entries whose products are all part of this merge (and include a removed one) are now decided, and so
 * is entry `planIndex` (0-based) when given. Returns the new plan, or null when nothing changed.
 */
export function markPlanMerged(plan: PlanEntry[], keep: string, removes: string[], date: string, planIndex?: number): { plan: PlanEntry[]; report: string[] } | null {
  const next = clone(plan);
  const all = new Set([keep, ...removes]);
  const report: string[] = [];
  next.forEach((entry, i) => {
    if (entry.applied || entry.decision) return;
    const covered = entry.products.every(id => all.has(id)) && entry.products.some(id => removes.includes(id));
    if (!covered && i !== planIndex) return;
    Object.assign(entry, { applied: true, decision: 'merged', decided_on: date, kept: keep });
    report.push(`merge plan entry ${i + 1} (${entry.kind}) marked applied`);
  });
  return report.length > 0 ? { plan: next, report } : null;
}

/** Record that the products of entry `i` (0-based) stay separate. */
export function declinePlanEntry(plan: PlanEntry[], i: number, reason: string, date: string): PlanEntry[] {
  const entry = plan[i];
  if (!entry) throw new Error(`no merge plan entry ${i + 1}`);
  if (!isOpenEntry(entry)) throw new Error(`entry ${i + 1} is already decided (${entry.decision ?? 'applied'}${entry.kept ? `, kept ${entry.kept}` : ''})`);
  if (reason.trim() === '') throw new Error('give a reason for keeping the products separate');
  const next = clone(plan);
  Object.assign(next[i] as PlanEntry, { decision: 'kept-separate', decided_on: date, reason: reason.trim() });
  return next;
}

/** Migration map rows that produced a removed product now map to the kept one. Null when none did. */
export function remapMigrationMap(text: string, keep: string, removes: string[]): { text: string; changed: number } | null {
  const map = JSON.parse(text) as Record<string, { product?: string }>;
  let changed = 0;
  for (const entry of Object.values(map)) {
    if (entry && entry.product && removes.includes(entry.product)) {
      entry.product = keep;
      changed++;
    }
  }
  return changed > 0 ? { text: json(map), changed } : null;
}

export const serializePlan = (plan: PlanEntry[]): string => json(plan);
