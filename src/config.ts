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
  update: (productId: string) => `data/updates/${productId}.json`,
  capture: (id: string) => `data/captures/${id.slice(0, 4)}/${id}.md`,
  /** Duplicate review list written by the migration; entries are marked when decided. */
  mergePlan: 'migration/merge-plan.json',
  /** Migration source row -> product id; rows of a merged product are pointed at the kept one. */
  migrationMap: 'migration/source-map.json',
};

/** Paths outside data/ that a write may touch: the two migration files a merge updates. */
export const writableOutsideData: readonly string[] = [paths.mergePlan, paths.migrationMap];

const UPDATES_PATH = /^data\/updates\/[a-z0-9]+(-[a-z0-9]+)*\.json$/;
/** The year folder must equal the year the capture id starts with. */
const CAPTURE_PATH = /^data\/captures\/([0-9]{4})\/\1-[0-9]{2}-[0-9]{2}(-[a-z0-9]+)+\.md$/;

/**
 * True when a write may touch `path`: a path under data/ (or one of the two migration files) without
 * '..'. Under data/updates/ and data/captures/ only the exact file shapes are allowed:
 * data/updates/<product-id>.json and data/captures/<yyyy>/<capture-id>.md.
 */
export function isWritablePath(path: string): boolean {
  if (path.includes('..') || path.includes('//') || path.includes('\\')) return false;
  if (writableOutsideData.includes(path)) return true;
  if (!path.startsWith('data/')) return false;
  if (path.startsWith('data/updates/')) return UPDATES_PATH.test(path);
  if (path.startsWith('data/captures/')) return CAPTURE_PATH.test(path);
  return true;
}
