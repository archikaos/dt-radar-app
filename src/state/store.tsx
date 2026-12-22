// Application state: the connection, the loaded index, own writes waiting for
// the index to be rebuilt, and a dossier cache.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { config } from '../config.ts';
import { describeError } from '../lib/client.ts';
import type { RepoClient } from '../lib/client.ts';
import { DemoClient } from '../lib/demo.ts';
import { GitHubClient } from '../lib/github.ts';
import { loadDossier, loadIndex } from '../lib/load.ts';
import { applyOverlay } from '../lib/overlay.ts';
import type { PendingWrite } from '../lib/overlay.ts';
import type { WriteContext, WriteResult } from '../lib/records.ts';
import { forgetDevice, loadConnection, loadPending, saveConnection, savePending } from '../lib/storage.ts';
import type { Connection } from '../lib/storage.ts';
import type { Dossier, RadarIndex } from '../lib/types.ts';

export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface AppState {
  demo: boolean;
  connection: Connection | null;
  client: RepoClient | null;
  /** The index with own pending writes laid over it. */
  index: RadarIndex | null;
  loadState: LoadState;
  loadError: string | null;
  refreshing: boolean;
  pending: PendingWrite[];
  writeContext: WriteContext | null;
  notice: string | null;
  setNotice(message: string | null): void;
  /** Test the connection by reading the index; on success store it. Rejects with the reason. */
  connect(connection: Connection): Promise<void>;
  refresh(): Promise<void>;
  forget(): Promise<void>;
  recordWrite(result: WriteResult): void;
  getDossier(id: string): Promise<Dossier | null>;
}

const AppContext = createContext<AppState | null>(null);

export function isDemoMode(): boolean {
  const flag = import.meta.env.VITE_DEMO;
  if (flag === '1' || flag === 'true') return true;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('demo') === '1';
}

function makeClient(connection: Connection): RepoClient {
  return new GitHubClient({ owner: connection.owner, repo: connection.repo, token: connection.token });
}

export interface AppProviderProps {
  children: ReactNode;
  /** Tests pass a ready client; the provider then skips storage and demo detection. */
  client?: RepoClient;
}

export function AppProvider({ children, client: injected }: AppProviderProps) {
  const demo = useMemo(() => (injected ? injected.demo : isDemoMode()), [injected]);
  const [connection, setConnection] = useState<Connection | null>(() => (injected || demo ? null : loadConnection()));
  const client = useMemo<RepoClient | null>(() => {
    if (injected) return injected;
    if (demo) return new DemoClient();
    return connection ? makeClient(connection) : null;
  }, [injected, demo, connection]);

  const scope = connection ? `${connection.owner}/${connection.repo}` : '';
  const [rawIndex, setRawIndex] = useState<RadarIndex | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState<PendingWrite[]>(() => (connection && !demo ? loadPending(`${connection.owner}/${connection.repo}`) : []));
  const [notice, setNotice] = useState<string | null>(null);
  const dossiers = useRef(new Map<string, Promise<Dossier | null>>());
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const loadSeq = useRef(0);

  useEffect(() => {
    if (!demo && scope !== '') savePending(scope, pending);
  }, [demo, scope, pending]);

  const load = useCallback(async (target: RepoClient, quiet: boolean) => {
    const seq = ++loadSeq.current;
    if (quiet) setRefreshing(true);
    else { setLoadState('loading'); setLoadError(null); }
    try {
      const index = await loadIndex(target);
      // Drop own writes the index now contains.
      const waiting = pendingRef.current;
      const still: PendingWrite[] = [];
      for (const write of waiting) {
        let included = false;
        try { included = index.built_from !== '' && await target.contains(write.commitSha, index.built_from); } catch { included = false; }
        if (!included) still.push(write);
      }
      if (seq !== loadSeq.current) return;
      dossiers.current.clear();
      setRawIndex(index);
      // Keep writes recorded while this load was running.
      setPending(current => [...still, ...current.filter(write => !waiting.includes(write))]);
      setLoadState('ready');
      setLoadError(null);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      if (!quiet) { setLoadState('error'); setLoadError(describeError(err)); }
    } finally {
      if (seq === loadSeq.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!client) { setRawIndex(null); setLoadState('idle'); return; }
    void load(client, false);
  }, [client, load]);

  // While own writes wait for the index workflow, re-read the index periodically.
  useEffect(() => {
    if (!client || client.demo || pending.length === 0) return;
    const timer = setInterval(() => { void load(client, true); }, config.indexPollMs);
    return () => clearInterval(timer);
  }, [client, pending.length, load]);

  const connect = useCallback(async (next: Connection) => {
    const candidate = makeClient(next);
    await loadIndex(candidate);
    saveConnection(next);
    setPending([]);
    setConnection(next);
  }, []);

  const refresh = useCallback(async () => {
    if (client) await load(client, rawIndex !== null);
  }, [client, load, rawIndex]);

  const forget = useCallback(async () => {
    await forgetDevice();
    loadSeq.current += 1;
    dossiers.current.clear();
    setPending([]);
    setRawIndex(null);
    setConnection(null);
    setLoadState('idle');
  }, []);

  const recordWrite = useCallback((result: WriteResult) => {
    dossiers.current.clear();
    setPending(current => [...current, { ...result, at: new Date().toISOString() }]);
  }, []);

  const getDossier = useCallback((id: string) => {
    if (!client) return Promise.resolve(null);
    const cached = dossiers.current.get(id);
    if (cached) return cached;
    const request = loadDossier(client, id);
    dossiers.current.set(id, request);
    request.catch(() => { dossiers.current.delete(id); });
    return request;
  }, [client]);

  const index = useMemo(() => (rawIndex ? applyOverlay(rawIndex, pending) : null), [rawIndex, pending]);

  const writeContext = useMemo<WriteContext | null>(() => {
    if (!index?.taxonomy) return null;
    return {
      taxonomy: index.taxonomy,
      productIds: new Set(index.products.map(p => p.id)),
      vendorIds: new Set(index.vendors.map(v => v.id)),
    };
  }, [index]);

  const value: AppState = {
    demo, connection, client, index, loadState, loadError, refreshing, pending, writeContext,
    notice, setNotice, connect, refresh, forget, recordWrite, getDossier,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error('useApp must be used inside AppProvider');
  return state;
}

export interface AsyncResult<T> { status: 'loading' | 'ready' | 'error'; data: T | null; error: string | null; reload(): void }

/** Run an async read when `deps` change; ignores results that arrive after a newer run started. */
export function useAsync<T>(run: () => Promise<T>, deps: unknown[]): AsyncResult<T> {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; data: T | null; error: string | null }>({ status: 'loading', data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState(current => ({ status: 'loading', data: current.data, error: null }));
    run().then(
      data => { if (live) setState({ status: 'ready', data, error: null }); },
      err => { if (live) setState({ status: 'error', data: null, error: describeError(err) }); },
    );
    return () => { live = false; };
  }, [...deps, tick]);
  const reload = useCallback(() => setTick(n => n + 1), []);
  return { ...state, reload };
}
