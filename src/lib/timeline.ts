// Product timelines (data/updates/<product-id>.json) and captures
// (data/captures/<yyyy>/<id>.md): ordering, labels, and the two changes a
// person makes to them (retract an entry; assign or dismiss a capture).

import { humanize } from './format.ts';
import type { CaptureFrontMatter, IndexCapture, IndexProduct, RadarIndex, UpdateEntry, UpdatesFile } from './types.ts';

/** Entries by date, newest first; the same order the index build uses. */
export function newestFirst(entries: readonly UpdateEntry[]): UpdateEntry[] {
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/** What the Timeline shows: entries that are not retracted, newest first. */
export function timelineOf(product: Pick<IndexProduct, 'updates'>): UpdateEntry[] {
  return newestFirst((product.updates ?? []).filter(entry => !entry.retracted));
}

/** Captures no product was recognised in, newest first. */
export function inboxOf(index: Pick<RadarIndex, 'captures'>): IndexCapture[] {
  return (index.captures ?? [])
    .filter(capture => capture.triage === 'unmatched')
    .sort((a, b) => b.received.localeCompare(a.received) || b.id.localeCompare(a.id));
}

const UPDATE_STATE_LABELS: Record<string, string> = {
  'vendor-claim': 'Vendor claim',
  'internal-note': 'Internal note',
};

export function updateStateLabel(state: string): string {
  return UPDATE_STATE_LABELS[state] ?? humanize(state);
}

export function updateStateTone(state: string): 'warn' | 'info' | 'muted' {
  if (state === 'vendor-claim') return 'warn';
  if (state === 'internal-note') return 'info';
  return 'muted';
}

export const REASON_MAX = 200;

/**
 * The timeline file with one entry marked retracted. Nothing else changes: the other entries, the
 * other fields of the entry and the key order stay as they are. Throws when the entry is missing or
 * already retracted.
 */
export function retractEntry(file: UpdatesFile, entryId: string, reason: string, on: string): UpdatesFile {
  const entry = file.entries.find(e => e.id === entryId);
  if (!entry) throw new Error(`the timeline of "${file.id}" has no entry "${entryId}"`);
  if (entry.retracted) throw new Error(`entry "${entryId}" was already retracted on ${entry.retracted.on}`);
  return {
    ...file,
    entries: file.entries.map(e => (e === entry ? { ...e, retracted: { on, reason: reason.trim() } } : e)),
  };
}

/** Front matter of a capture after a person assigned products: the workstation reads it again. */
export function assignCapture(front: CaptureFrontMatter, productIds: readonly string[]): CaptureFrontMatter {
  return { ...front, products: [...new Set(productIds)], triage: 'pending' };
}

/** Front matter of a capture a person set aside. */
export function dismissCapture(front: CaptureFrontMatter): CaptureFrontMatter {
  return { ...front, triage: 'dismissed' };
}
