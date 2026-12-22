// Everything the app keeps on the device. All keys start with "radar.".
//   localStorage   radar.connection  owner, repo, token, optional expiry reminder
//   localStorage   radar.noteDraft   the note being written
//   localStorage   radar.setDraft.<id or new>   a comparison set being edited
//   sessionStorage radar.pending     own writes not yet in the index

import type { PendingWrite } from './overlay.ts';

const PREFIX = 'radar.';
const CONNECTION_KEY = `${PREFIX}connection`;
const DRAFT_KEY = `${PREFIX}noteDraft`;
const PENDING_KEY = `${PREFIX}pending`;

export interface Connection {
  owner: string;
  repo: string;
  token: string;
  /** Date typed by the user as a reminder; the API does not expose the real expiry to a browser. */
  expiry?: string;
}

function read<T>(store: Storage | undefined, key: string): T | null {
  try {
    const raw = store?.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

function write(store: Storage | undefined, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch { /* storage full or unavailable: the app keeps working without it */ }
}

function remove(store: Storage | undefined, key: string): void {
  try { store?.removeItem(key); } catch { /* ignore */ }
}

const local = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
const session = (): Storage | undefined => (typeof sessionStorage === 'undefined' ? undefined : sessionStorage);

export function loadConnection(): Connection | null {
  const value = read<Connection>(local(), CONNECTION_KEY);
  if (!value || typeof value.owner !== 'string' || typeof value.repo !== 'string' || typeof value.token !== 'string') return null;
  return value;
}
export function saveConnection(connection: Connection): void { write(local(), CONNECTION_KEY, connection); }

export function loadDraft<T>(): T | null { return read<T>(local(), DRAFT_KEY); }
export function saveDraft(draft: unknown): void { write(local(), DRAFT_KEY, draft); }
export function clearDraft(): void { remove(local(), DRAFT_KEY); }

const setDraftKey = (key: string) => `${PREFIX}setDraft.${key}`;
export function loadSetDraft<T>(key: string): T | null { return read<T>(local(), setDraftKey(key)); }
export function saveSetDraft(key: string, draft: unknown): void { write(local(), setDraftKey(key), draft); }
export function clearSetDraft(key: string): void { remove(local(), setDraftKey(key)); }

export function loadPending(scope: string): PendingWrite[] {
  const value = read<{ scope: string; writes: PendingWrite[] }>(session(), PENDING_KEY);
  return value && value.scope === scope && Array.isArray(value.writes) ? value.writes : [];
}
export function savePending(scope: string, writes: PendingWrite[]): void {
  if (writes.length === 0) remove(session(), PENDING_KEY);
  else write(session(), PENDING_KEY, { scope, writes });
}

function clearPrefixed(store: Storage | undefined): void {
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && key.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch { /* ignore */ }
}

/**
 * Remove everything this app stored on the device: its localStorage and
 * sessionStorage entries and every Cache Storage bucket of the origin.
 */
export async function forgetDevice(): Promise<void> {
  clearPrefixed(local());
  clearPrefixed(session());
  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      await Promise.all(names.map(name => caches.delete(name)));
    } catch { /* Cache Storage unavailable */ }
  }
}

/** Days until the typed expiry date; null when none was given. Negative when past. */
export function daysUntil(date: string | undefined, now: Date = new Date()): number | null {
  if (!date) return null;
  const target = Date.parse(`${date}T00:00:00`);
  if (Number.isNaN(target)) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((target - start) / 86400000);
}
