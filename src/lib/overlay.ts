// The index is rebuilt by a workflow some seconds after each commit. Until then
// the records the app just wrote are laid over the loaded index in memory.

import type { WriteResult } from './records.ts';
import { paths } from '../config.ts';
import { newestFirst } from './timeline.ts';
import type { Comparison, IndexCapture, IndexEvalRequest, IndexNote, IndexProduct, RadarIndex, Relation } from './types.ts';

export type PendingWrite = WriteResult & { at: string };

export function applyOverlay(index: RadarIndex, pending: PendingWrite[]): RadarIndex {
  if (pending.length === 0) return index;

  const vendors = new Map(index.vendors.map(v => [v.id, v]));
  const products = new Map<string, IndexProduct>(index.products.map(p => [p.id, p]));
  const notes = new Map<string, IndexNote>(index.notes.map(n => [n.id, n]));
  const requests = new Map<string, IndexEvalRequest>(index.eval_requests.map(r => [r.id, r]));
  const comparisons = new Map<string, Comparison>(index.comparisons.map(c => [c.id, c]));
  const captures = new Map<string, IndexCapture>(index.captures.map(c => [c.id, c]));
  let capturesChanged = false;
  const typeOfSubtype = new Map<string, string>();
  for (const type of index.taxonomy?.types ?? []) for (const subtype of type.subtypes) typeOfSubtype.set(subtype.id, type.id);

  for (const write of pending) {
    for (const vendor of write.vendors) vendors.set(vendor.id, vendor);
    for (const product of write.products) {
      const previous = products.get(product.id);
      products.set(product.id, {
        relations_in: [], note_ids: [], comparison_ids: [], evaluated_via: [], dossier: null, eval: 'none', updates: [], capture_ids: [], run_history: [],
        ...previous,
        ...product,
        type: typeOfSubtype.get(product.primary_subtype) ?? null,
        vendor_name: null,
      });
    }
    for (const note of write.notes) {
      const { body: _body, ...rest } = note;
      notes.set(note.id, rest);
    }
    for (const comparison of write.comparisons ?? []) comparisons.set(comparison.id, comparison);
    // A merge: the kept product shows the moved dossier; removed records leave the list.
    for (const [from, to] of Object.entries(write.dossierMoves ?? {})) {
      const source = products.get(from);
      const kept = products.get(to);
      if (source?.dossier && kept && !kept.dossier) products.set(to, { ...kept, dossier: source.dossier });
    }
    for (const id of write.removedProducts ?? []) products.delete(id);
    for (const id of write.removedComparisons ?? []) comparisons.delete(id);
    // A retraction: the product shows the timeline file as it was written.
    for (const file of write.updates ?? []) {
      const product = products.get(file.id);
      if (product) products.set(file.id, { ...product, updates: newestFirst(file.entries) });
    }
    // An assigned or dismissed capture: new front matter, the same text.
    for (const front of write.captures ?? []) {
      const previous = captures.get(front.id);
      captures.set(front.id, { ...front, path: previous?.path ?? paths.capture(front.id), excerpt: previous?.excerpt ?? '' });
      capturesChanged = true;
    }
    for (const request of write.evalRequests) {
      if (!requests.has(request.id)) requests.set(request.id, { ...request, path: `data/eval-requests/${request.id}.json`, state: 'queued' });
    }
  }

  // Derived fields, recomputed the way the index build does.
  const relationsIn = new Map<string, Relation[]>();
  for (const product of products.values()) {
    for (const relation of product.relations) {
      if (!products.has(relation.product) || relation.product === product.id) continue;
      const list = relationsIn.get(relation.product) ?? [];
      list.push({ type: relation.type, product: product.id, ...(relation.note === undefined ? {} : { note: relation.note }) });
      relationsIn.set(relation.product, list);
    }
  }
  const sortedNotes = [...notes.values()].sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));
  const noteIds = new Map<string, string[]>();
  for (const note of sortedNotes) {
    for (const id of new Set(note.products.map(p => p.id))) {
      const list = noteIds.get(id) ?? [];
      list.push(note.id);
      noteIds.set(id, list);
    }
  }
  const comparisonIds = new Map<string, string[]>();
  for (const comparison of comparisons.values()) {
    for (const id of comparison.products) {
      const list = comparisonIds.get(id) ?? [];
      list.push(comparison.id);
      comparisonIds.set(id, list);
    }
  }
  const sortedCaptures = [...captures.values()].sort((a, b) => b.received.localeCompare(a.received) || b.id.localeCompare(a.id));
  const captureIds = new Map<string, string[]>();
  for (const capture of sortedCaptures) {
    for (const id of capture.products) captureIds.set(id, [...(captureIds.get(id) ?? []), capture.id]);
  }
  const queued = new Set([...requests.values()].filter(r => r.state === 'queued').map(r => r.product));

  const merged = [...products.values()].map(product => ({
    ...product,
    vendor_name: vendors.get(product.vendor)?.name ?? null,
    relations_in: relationsIn.get(product.id) ?? [],
    note_ids: noteIds.get(product.id) ?? [],
    comparison_ids: comparisonIds.get(product.id) ?? [],
    capture_ids: capturesChanged ? captureIds.get(product.id) ?? [] : product.capture_ids,
    eval: queued.has(product.id) ? 'queued' as const : product.dossier ? 'done' as const : 'none' as const,
  }));

  return {
    ...index,
    vendors: [...vendors.values()],
    products: merged,
    notes: sortedNotes,
    comparisons: [...comparisons.values()],
    captures: capturesChanged ? sortedCaptures : index.captures,
    eval_requests: [...requests.values()].sort((a, b) => a.requested_at.localeCompare(b.requested_at) || a.id.localeCompare(b.id)),
  };
}

/** Body of a note written in this session and not yet in the index. */
export function pendingNoteBody(pending: PendingWrite[], noteId: string): string | null {
  for (const write of pending) {
    const note = write.notes.find(n => n.id === noteId);
    if (note) return note.body;
  }
  return null;
}
