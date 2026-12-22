// The only place where deployment-specific defaults live. Nothing here is secret.

export const config = {
  appName: 'Radar',
  /** Pre-filled on the Connect screen; the user can change both. */
  defaultOwner: 'archikaos',
  defaultRepo: 'dt-radar',
  apiBase: 'https://api.github.com',
  mainBranch: 'main',
  indexBranch: 'index',
  evalBranchPrefix: 'eval/',
  /** Values written into a new product stub. Each is checked against the taxonomy at runtime. */
  stub: {
    status: 'discovered',
    subtype: 'unclassified',
    kind: 'software',
    origin: 'commercial',
    licenseModel: 'unknown',
    reason: 'added from the app',
  },
  /** Note kinds that show the trial block. */
  trialKinds: ['trial', 'beta'],
  acceptReason: 'accepted agent proposal',
  /** How often the index is re-read while own writes are waiting for it (ms). */
  indexPollMs: 20000,
  commitRetries: 3,
} as const;

export const paths = {
  index: 'index.json',
  indexDossier: (id: string) => `dossiers/${id}.json`,
  product: (id: string) => `data/products/${id}.json`,
  vendor: (id: string) => `data/vendors/${id}.json`,
  dossier: (id: string) => `data/dossiers/${id}.json`,
  comparison: (id: string) => `data/comparisons/${id}.json`,
  evalRequest: (id: string) => `data/eval-requests/${id}.json`,
  note: (id: string) => `data/notes/${id.slice(0, 4)}/${id}.md`,
  /** Duplicate review list written by the migration; entries are marked when decided. */
  mergePlan: 'migration/merge-plan.json',
  /** Migration source row -> product id; rows of a merged product are pointed at the kept one. */
  migrationMap: 'migration/notion-map.json',
};

/** Paths outside data/ that a write may touch: the two migration files a merge updates. */
export const writableOutsideData: readonly string[] = [paths.mergePlan, paths.migrationMap];
