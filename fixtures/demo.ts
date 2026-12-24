// Synthetic data for the demo mode and the tests. Every name, product, vendor,
// subtype, price and quote in this file is invented.

import type { Comparison, Dossier, EvalForm, IndexCapture, IndexNote, IndexProduct, OpenQuestion, Product, RadarIndex, RunAttempt, RunLogEntry, Taxonomy, UpdatesFile, Vendor } from '../src/lib/types.ts';

export const demoTaxonomy: Taxonomy = {
  version: 1,
  types: [
    {
      id: 'sheets', label: 'Sheets',
      subtypes: [
        { id: 'sheet-editor', label: 'Sheet editor', rule: 'Edits tabular sheets as its main job.', comparable: true },
        { id: 'sheet-addin', label: 'Sheet add-in', rule: 'Extends a sheet editor.', comparable: true },
      ],
    },
    {
      id: 'rendering', label: 'Rendering',
      subtypes: [
        { id: 'still-renderer', label: 'Still renderer', rule: 'Produces still images from a scene.', comparable: true },
        { id: 'render-queue', label: 'Render queue', rule: 'Schedules render jobs on other machines.', comparable: false },
      ],
    },
    {
      id: 'unclassified', label: 'Unclassified',
      subtypes: [{ id: 'unclassified', label: 'Unclassified', rule: 'Not yet assigned to a subtype.', comparable: false }],
    },
  ],
  statuses: [
    { id: 'discovered', label: 'Discovered', meaning: 'Recorded; no research done.', group: 'pipeline' },
    { id: 'evaluating', label: 'Evaluating', meaning: 'A trial or review is running.', group: 'pipeline' },
    { id: 'approved', label: 'Approved', meaning: 'May be used on request.', group: 'in_use' },
    { id: 'standard', label: 'Standard', meaning: 'Installed for everyone.', group: 'in_use' },
    { id: 'rejected', label: 'Rejected', meaning: 'Reviewed and turned down.', group: 'closed' },
    { id: 'retired', label: 'Retired', meaning: 'No longer used.', group: 'closed' },
  ],
  enums: {
    claim_state: ['verified', 'vendor-claim-unverified', 'not-found', 'not-published', 'not-applicable', 'conflicting', 'user-observed', 'not-researched', 'superseded'],
    source_type: ['own-note', 'legal-page', 'docs-page', 'review-site', 'landing-page'],
    relation_type: ['similar_to', 'pairs_with', 'extends'],
    note_kind: ['meeting', 'demo', 'trial', 'other'],
    host_platform: ['desktop', 'web', 'mobile', 'plugin'],
    kind: ['software', 'service'],
    origin: ['commercial', 'open-source'],
    license_model: ['free', 'subscription', 'perpetual', 'unknown'],
    cost_unit: ['seat-year', 'one-off', 'unknown'],
    modality: ['text', 'image'],
    office: ['north', 'south'],
    studio: ['education', 'healthcare', 'workplace', 'civic'],
    adoption_scope: ['project', 'studio', 'discipline', 'firm'],
    requirement: ['current', 'requested', 'elevated'],
    promise_basis: ['contract', 'roadmap', 'beta'],
    update_type: ['release', 'feature', 'pricing', 'licensing', 'compatibility', 'ownership', 'security', 'deprecation', 'roadmap', 'contact', 'other'],
    capture_origin: ['newsletter', 'vendor-email', 'chat', 'scratch', 'other'],
  },
  scoring: {
    rubric: [
      { score: 0, label: 'No capability' },
      { score: 1, label: 'Limited capability' },
      { score: 2, label: 'Acceptable capability' },
      { score: 3, label: 'Excellent capability' },
    ],
  },
};

export const demoForm: EvalForm = {
  form_version: '1.0.0',
  flag_codes: [
    { code: 'PRICE-NOT-LISTED', default_severity: 'info', meaning: 'No list price is published.' },
    { code: 'SINGLE-SOURCE', default_severity: 'warn', meaning: 'No independent source was found.' },
  ],
  sections: [
    {
      id: 'A', key: 'who', label: 'Who makes it', class: 'FACT', required: true,
      intro: 'Who makes the product.',
      fields: [
        { id: 'ident.maker', label: 'Maker', type: 'string', required: true, comparable: false },
        { id: 'ident.homepage', label: 'Product page', type: 'url', required: true, comparable: false },
      ],
    },
    {
      id: 'B', key: 'does', label: 'Function summary', class: 'FACT', required: true,
      fields: [
        { id: 'func.summary', label: 'Main function', type: 'text', required: true, comparable: true },
        { id: 'func.formats', label: 'File formats', type: 'list', required: true, comparable: true },
      ],
    },
    {
      id: 'C', key: 'runs', label: 'Runs where', class: 'FACT', required: true,
      fields: [
        { id: 'run.os', label: 'Runs on', type: 'list', required: true, comparable: true },
        { id: 'run.offline', label: 'Works offline', type: 'enum', required: false, comparable: true },
      ],
    },
    {
      id: 'H', key: 'price', label: 'Price', class: 'FACT', required: true,
      fields: [
        { id: 'cost.list_price', label: 'List price', type: 'object', required: true, comparable: true },
        { id: 'cost.trial', label: 'Trial offered', type: 'enum', required: false, comparable: false },
      ],
    },
    {
      id: 'O', key: 'flagged', label: 'Flagged points', class: 'ASSESSMENT', required: true,
      fields: [{ id: 'flag.list', label: 'Flag list', type: 'list', dossier_path: 'flags', comparable: false }],
    },
    {
      id: 'P', key: 'ask', label: 'Asks', class: 'ASSESSMENT', required: true,
      fields: [{ id: 'ask.list', label: 'Question list', type: 'list', dossier_path: 'questions', comparable: false }],
    },
    {
      id: 'Q', key: 'recommend', label: 'Recommendation', class: 'ASSESSMENT', required: true,
      fields: [{ id: 'next.step', label: 'Recommended step', type: 'enum', required: true, comparable: false }],
    },
  ],
};

export const demoVendors: Vendor[] = [
  { id: 'acme-software', name: 'Acme Software', website: 'https://acme.example' },
  { id: 'globex-labs', name: 'Globex Labs', website: 'https://globex.example' },
  { id: 'initech-tools', name: 'Initech Tools' },
];

const TYPE_OF: Record<string, string> = {
  'sheet-editor': 'sheets', 'sheet-addin': 'sheets', 'still-renderer': 'rendering', 'render-queue': 'rendering', unclassified: 'unclassified',
};

function product(partial: Partial<IndexProduct> & Pick<IndexProduct, 'id' | 'name' | 'vendor' | 'primary_subtype' | 'status'>): IndexProduct {
  return {
    aliases: [],
    previous_names: [],
    secondary_subtypes: [],
    status_history: [{ date: '2026-01-10', from: null, to: partial.status, reason: 'synthetic record' }],
    host_platforms: [],
    kind: 'software',
    origin: 'commercial',
    host_versions: [],
    license_model: 'unknown',
    offices: [],
    relations: [],
    tags: [],
    created: '2026-01-10',
    created_by: 'human',
    type: TYPE_OF[partial.primary_subtype] ?? null,
    vendor_name: demoVendors.find(v => v.id === partial.vendor)?.name ?? null,
    relations_in: [],
    note_ids: [],
    comparison_ids: [],
    evaluated_via: [],
    dossier: null,
    eval: 'none',
    updates: [],
    capture_ids: [],
    run_history: [],
    ...partial,
  };
}

/**
 * Captures: text as it was received. The first one was filed and produced the timeline of Acme Sheets;
 * the second names no product the list knows, so it waits in the inbox.
 */
export const demoCaptures: IndexCapture[] = [
  {
    id: '2026-04-28-offline-mode-rumour-e5f6', date: '2026-04-28', received: '2026-04-28T09:12:00Z', channel: 'slack', origin: 'chat',
    subject: 'Offline mode for the grid tool?', slack_ts: '1777367520.000200', products: [], triage: 'unmatched',
    path: 'data/captures/2026/2026-04-28-offline-mode-rumour-e5f6.md',
    excerpt: 'Offline mode for the grid tool? Someone at the user group said the grid tool gets an offline mode this autumn. No version or date was given. Synthetic text.',
  },
  {
    id: '2026-04-20-acme-sheets-4-2-a1b2', date: '2026-04-20', received: '2026-04-20T15:04:05Z', channel: 'slack', origin: 'newsletter',
    subject: 'Acme Sheets 4.2 is out', sender_org: 'acme.example', slack_ts: '1776697445.000100', products: ['acme-sheets'], triage: 'filed',
    path: 'data/captures/2026/2026-04-20-acme-sheets-4-2-a1b2.md',
    excerpt: 'Acme Sheets 4.2 is out Acme Sheets 4.2 was released on 19 April 2026. It adds export of sheet lists to .xlsx files. From 1 July 2026 the price of a seat rises from $120 to $135 per year. Coming later in 2026: a batch renumbering command is planned for version 5. Synthetic text.',
  },
];

export const demoCaptureBodies: Record<string, string> = {
  '2026-04-28-offline-mode-rumour-e5f6': 'Offline mode for the grid tool?\n\nSomeone at the user group said the grid tool gets an offline mode this autumn. No version or date was given. Synthetic text.\n',
  '2026-04-20-acme-sheets-4-2-a1b2': 'Acme Sheets 4.2 is out\n\nAcme Sheets 4.2 was released on 19 April 2026. It adds export of sheet lists to .xlsx files.\n\nFrom 1 July 2026 the price of a seat rises from $120 to $135 per year.\n\nComing later in 2026: a batch renumbering command is planned for version 5. Synthetic text.\n',
};

/** Timeline files as stored on main (data/updates/<product-id>.json), in the order they were recorded. */
export const demoUpdates: UpdatesFile[] = [
  {
    id: 'acme-sheets',
    entries: [
      {
        id: 'u-001', date: '2026-04-19', recorded: '2026-04-20', type: 'release',
        statement: 'Version 4.2 was released and adds export of sheet lists to .xlsx files.',
        quote: 'Acme Sheets 4.2 was released on 19 April 2026. It adds export of sheet lists to .xlsx files.',
        capture: '2026-04-20-acme-sheets-4-2-a1b2', version: '4.2', state: 'vendor-claim',
      },
      {
        id: 'u-002', date: '2026-07-01', recorded: '2026-04-20', type: 'pricing',
        statement: 'The price of a seat rises from $120 to $135 per year on 1 July 2026.',
        quote: 'From 1 July 2026 the price of a seat rises from $120 to $135 per year.',
        capture: '2026-04-20-acme-sheets-4-2-a1b2', state: 'vendor-claim',
        impact: {
          checked: '2026-04-20', dossier_version: 1,
          targets: [{ target: 'price.list_price', label: 'List prices by tier', effect: 'changes', was: 'Seat 120 USD seat year', note: 'The seat price rises from USD 120 to USD 135 per year on 2026-07-01.' }],
        },
      },
      {
        id: 'u-003', date: '2026-04-20', recorded: '2026-04-20', type: 'roadmap',
        statement: 'A batch renumbering command is planned for version 5.',
        quote: 'a batch renumbering command is planned for version 5',
        capture: '2026-04-20-acme-sheets-4-2-a1b2', version: '5', promised: true, state: 'vendor-claim',
      },
    ],
  },
];

/** The entries of a product's timeline the way the index lists them: newest first. */
function indexUpdates(productId: string): IndexProduct['updates'] {
  const entries = demoUpdates.find(file => file.id === productId)?.entries ?? [];
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/** A synthetic attempt record (run-log.schema.json); fields not given are typical of a local run. */
function attempt(partial: Partial<RunAttempt> & Pick<RunAttempt, 'id' | 'request_id' | 'attempt' | 'started' | 'minutes' | 'outcome'>): RunAttempt {
  const ended = new Date(Date.parse(partial.started) + partial.minutes * 60000).toISOString();
  return {
    kind: 'attempt', lane: 'main', engine: 'local', model: 'local-model-a', ended,
    usage: { searches: 30, search_limit: 40, fetches: 58, fetch_limit: 85, registry_lookups: 1, budget_exhausted: false },
    model_calls: { total: 42, failed: 0, by_step: { extract: 24, verify: 10, identity: 2, categorize: 1, assess: 4, summary: 1 } },
    tokens: { input: 410000, output: 52000 }, cost: { billing: 'local' }, privacy_refusals: { queries: 0, prompts: 0 },
    ...partial,
  };
}

/**
 * Run histories as the index lists them (oldest first). Acme Sheets: a run by hand accepted by a person,
 * then a refresh that failed the gate locally, was handed to the advanced model and was accepted.
 * Globex Grid: an interrupted run, a run without evidence, a retry by a person and a failed API run.
 */
/** Runs that stopped with a question: a possible duplicate and a missing product page. */
export const demoOpenQuestions: OpenQuestion[] = [
  {
    product: 'acme-sheets-connector', request_id: 'acme-sheets-connector-20260503T080000Z', attempt_id: 'acme-sheets-connector-20260503T080000Z@20260503T220000Z',
    asked: '2026-05-03T22:01:00Z', lane: 'main', engine: 'local', model: 'local-model', kind: 'duplicate',
    text: '"Acme Sheets Connector" (acme-sheets-connector) may duplicate "Acme Sheets" (acme-sheets): same vendor and one name contains the other. Is it the same product, a new product from a known vendor, or a rename?',
    candidates: [{ id: 'acme-sheets', name: 'Acme Sheets' }],
  },
  {
    product: 'initech-tabulate', request_id: 'initech-tabulate-20260503T081000Z', attempt_id: 'initech-tabulate-20260503T081000Z@20260503T230000Z',
    asked: '2026-05-03T23:02:00Z', lane: 'advanced', engine: 'claude-code', model: 'remote-model', kind: 'no-page',
    text: 'No product page could be confirmed for "Initech Tabulate" (none of the pages is the product page). Which URL should the evaluation start from?',
    candidates: [{ url: 'https://initech.example/' }, { url: 'https://initech.example/tabulate/manual.pdf' }],
  },
];

export const demoRunHistory: Record<string, RunLogEntry[]> = {
  'acme-sheets': [
    attempt({ id: 'acme-sheets-20260115T090000Z@20260115T090200Z', request_id: 'acme-sheets-20260115T090000Z', attempt: 1, lane: 'manual', started: '2026-01-15T09:02:00.000Z', minutes: 51, outcome: 'awaiting-review', reason: 'evaluated; the branch waits for a person to accept it', branch: 'eval/acme-sheets-20260115', dossier_version: 1 }),
    { kind: 'event', id: 'accepted:acme-sheets-20260115T090000Z@20260116T080000Z', event: 'accepted', at: '2026-01-16T08:00:00.000Z', request_id: 'acme-sheets-20260115T090000Z', by: 'person', dossier_version: 1, note: 'accepted from eval/acme-sheets-20260115' },
    attempt({ id: 'acme-sheets-20260301T120000Z@20260301T120100Z', request_id: 'acme-sheets-20260301T120000Z', attempt: 1, started: '2026-03-01T12:01:00.000Z', minutes: 47, outcome: 'handed-over', reason: 'quality gate not passed: 11 of 31 applicable required fields evidenced (at least 14 needed); branch removed, queued for the advanced model', branch: 'eval/acme-sheets-20260301' }),
    attempt({
      id: 'acme-sheets-20260301T120000Z@20260301T125500Z', request_id: 'acme-sheets-20260301T120000Z', attempt: 2, lane: 'advanced', engine: 'claude-code', model: 'claude-model-b',
      started: '2026-03-01T12:55:00.000Z', minutes: 38, outcome: 'accepted', reason: 'quality gate passed (19 of 31 required fields evidenced, 16 verified)', branch: 'eval/acme-sheets-20260301', dossier_version: 2,
      usage: { searches: 44, search_limit: 60, fetches: 81, fetch_limit: 100, registry_lookups: 2, budget_exhausted: false },
      model_calls: { total: 36, failed: 1, by_step: { extract: 20, verify: 9, identity: 2, categorize: 1, assess: 3, summary: 1 } },
      tokens: { input: 690000, output: 61000 }, cost: { billing: 'subscription', notional_usd: 3.1 }, privacy_refusals: { queries: 0, prompts: 1 },
    }),
  ],
  'globex-grid': [
    attempt({ id: 'globex-grid-20260401T070000Z@20260401T070100Z', request_id: 'globex-grid-20260401T070000Z', attempt: 1, started: '2026-04-01T07:01:00.000Z', minutes: 0, outcome: 'interrupted', reason: 'the run was killed, timed out or the machine restarted before it finished', model: 'unknown', model_calls: { total: 0, failed: 0, by_step: {} }, tokens: null, usage: { searches: 0, search_limit: 0, fetches: 0, fetch_limit: 0, registry_lookups: 0, budget_exhausted: false } }),
    attempt({ id: 'globex-grid-20260401T070000Z@20260401T073000Z', request_id: 'globex-grid-20260401T070000Z', attempt: 2, started: '2026-04-01T07:30:00.000Z', minutes: 12, outcome: 'no-evidence', reason: 'no claim with a verifiable quote could be recorded from 2 source(s); nothing was written' }),
    { kind: 'event', id: 'retry-requested:globex-grid-20260401T070000Z@20260402T090000Z', event: 'retry-requested', at: '2026-04-02T09:00:00.000Z', request_id: 'globex-grid-20260401T070000Z', by: 'person', to: 'main', note: 'queue --retry' },
    attempt({ id: 'globex-grid-20260401T070000Z@20260402T100000Z', request_id: 'globex-grid-20260401T070000Z', attempt: 3, lane: 'advanced', engine: 'api', model: 'claude-model-b', started: '2026-04-02T10:00:00.000Z', minutes: 9, outcome: 'failed', reason: 'the model service refused the credentials', cost: { billing: 'api', usd: 1.2 } }),
  ],
};

export const demoProducts: IndexProduct[] = [
  product({
    id: 'acme-sheets', name: 'Acme Sheets', vendor: 'acme-software', primary_subtype: 'sheet-editor', status: 'approved',
    aliases: ['Acme Sheets Pro'], website: 'https://acme.example/sheets',
    summary: 'Edits tabular sheets with formulas and pivot tables in a desktop and a web client. Imports and exports csv and xlsx files.',
    studios: ['education', 'healthcare'], adoption_scope: 'studio', evaluated_via: ['demo'],
    status_history: [
      { date: '2026-01-10', from: null, to: 'discovered', reason: 'synthetic record' },
      { date: '2026-02-01', from: 'discovered', to: 'evaluating', reason: 'Trial started' },
      { date: '2026-03-05', from: 'evaluating', to: 'approved', reason: 'Trial passed', ref: '2026-03-02-acme-sheets-demo-a1b2' },
    ],
    host_platforms: ['desktop', 'web'], host_versions: ['4', '5'], license_model: 'subscription',
    cost: { amount: 120, currency: 'USD', unit: 'seat-year', as_of: '2026-03-02', note: '10 seats' },
    offices: ['north'], tags: ['tables'],
    relations: [{ type: 'similar_to', product: 'globex-grid' }],
    relations_in: [{ type: 'extends', product: 'acme-sheets-connector', note: 'Needs version 5' }],
    note_ids: ['2026-03-02-acme-sheets-demo-a1b2'], comparison_ids: ['sheet-editors', 'sheet-editor-scorecard'],
    updates: indexUpdates('acme-sheets'), capture_ids: ['2026-04-20-acme-sheets-4-2-a1b2'], run_history: demoRunHistory['acme-sheets'] ?? [],
    dossier: {
      dossier_version: 2, generated_at: '2026-03-01T13:00:00Z',
      summary: 'Acme Sheets edits tabular sheets in a desktop and a web client. Synthetic record.',
      counts: { verified: 3, 'vendor-claim-unverified': 2, 'user-observed': 1, 'not-published': 1 }, flags: 1,
      proposed: { status: 'evaluating' },
    },
    eval: 'done',
    legacy: { old_category: 'Tables', imported: true },
  }),
  product({
    id: 'globex-grid', name: 'Globex Grid', vendor: 'globex-labs', primary_subtype: 'sheet-editor', status: 'evaluating', run_history: demoRunHistory['globex-grid'] ?? [],
    website: 'https://globex.example/grid',
    status_history: [
      { date: '2026-01-12', from: null, to: 'discovered', reason: 'synthetic record' },
      { date: '2026-04-10', from: 'discovered', to: 'evaluating', reason: 'Trial started' },
    ],
    host_platforms: ['web'], license_model: 'free', tags: ['tables'],
    studios: ['workplace'], adoption_scope: 'project', evaluated_via: ['trial'],
    relations_in: [{ type: 'similar_to', product: 'acme-sheets' }],
    note_ids: ['2026-04-10-globex-grid-trial-c3d4', '2026-03-02-acme-sheets-demo-a1b2'], comparison_ids: ['sheet-editors', 'sheet-editor-scorecard'],
    dossier: {
      dossier_version: 1, generated_at: '2026-04-01T08:00:00Z',
      summary: 'Globex Grid is a web sheet editor. Synthetic record.',
      counts: { verified: 2, 'not-found': 2, conflicting: 1 }, flags: 1, proposed: {},
    },
    eval: 'done',
  }),
  product({
    id: 'initech-tabulate', name: 'Initech Tabulate', vendor: 'initech-tools', primary_subtype: 'sheet-editor', status: 'discovered',
    host_platforms: ['desktop'], license_model: 'perpetual',
    needs_review: ['Vendor name not confirmed'], comparison_ids: ['sheet-editors', 'sheet-editor-scorecard'],
  }),
  product({
    id: 'acme-sheets-connector', name: 'Acme Sheets Connector', vendor: 'acme-software', primary_subtype: 'sheet-addin', status: 'standard',
    host_platforms: ['plugin'], host_versions: ['5'], license_model: 'subscription', offices: ['north', 'south'],
    relations: [{ type: 'extends', product: 'acme-sheets', note: 'Needs version 5' }],
  }),
  product({
    id: 'globex-render', name: 'Globex Render', vendor: 'globex-labs', primary_subtype: 'still-renderer', status: 'rejected',
    website: 'https://globex.example/render', host_platforms: ['desktop'], license_model: 'subscription', comparison_ids: ['render-pipeline'],
    status_history: [
      { date: '2026-01-15', from: null, to: 'discovered', reason: 'synthetic record' },
      { date: '2026-02-20', from: 'discovered', to: 'rejected', reason: 'Does not read the scene format in use' },
    ],
  }),
  product({
    id: 'initech-lumen', name: 'Initech Lumen', vendor: 'initech-tools', primary_subtype: 'still-renderer', status: 'retired',
    previous_names: ['Lumen Classic'], host_platforms: ['desktop'], license_model: 'perpetual', comparison_ids: ['render-pipeline'],
  }),
  product({
    id: 'acme-pixel-queue', name: 'Acme Pixel Queue', vendor: 'acme-software', primary_subtype: 'unclassified', status: 'discovered',
    website: 'https://acme.example/pixel-queue', created: '2026-05-02', eval: 'queued',
    status_history: [{ date: '2026-05-02', from: null, to: 'discovered', reason: 'added from the app' }],
  }),
];

export const demoNotes: IndexNote[] = [
  {
    id: '2026-04-10-globex-grid-trial-c3d4', title: 'Globex Grid trial', kind: 'trial', date: '2026-04-10',
    products: [{ id: 'globex-grid', relevance: 'primary' }], attendees: [],
    trial: { start: '2026-04-10', end: '2026-04-24', version_tested: '3.1', outcome: 'Formula support incomplete.' },
    findings: ['Pivot tables are missing in version 3.1.'],
    created_by: 'human', path: 'data/notes/2026/2026-04-10-globex-grid-trial-c3d4.md',
    excerpt: 'Two-week trial with three people. Synthetic note.',
  },
  {
    id: '2026-03-02-acme-sheets-demo-a1b2', title: 'Acme Sheets demo', kind: 'demo', date: '2026-03-02',
    products: [{ id: 'acme-sheets', relevance: 'primary' }, { id: 'globex-grid', relevance: 'mentioned' }],
    attendees: ['Pat Example, Acme Software'],
    findings: ['Import of 10,000 rows took 4 seconds on the demo machine.'],
    follow_ups: [{ text: 'Ask for a trial licence', done: true }],
    quoted_price: 'USD 120 per seat per year',
    created_by: 'human', path: 'data/notes/2026/2026-03-02-acme-sheets-demo-a1b2.md',
    excerpt: 'The rep showed row import and export. Synthetic note.',
  },
];

export const demoNoteBodies: Record<string, string> = {
  '2026-04-10-globex-grid-trial-c3d4': '## Trial\n\nTwo-week trial with three people. Synthetic note.\n\n- Sharing worked\n- Pivot tables are missing\n',
  '2026-03-02-acme-sheets-demo-a1b2': '## Demo\n\nThe rep showed row import and export. Synthetic note.\n\n---\n\nSee the [product page](https://acme.example/sheets).\n\n<b>raw html is shown as text</b>\n',
};

export const demoDossiers: Record<string, Dossier> = {
  'acme-sheets': {
    id: 'acme-sheets', form_version: '1.0.0', dossier_version: 2, generated_at: '2026-03-01T13:00:00Z',
    summary: 'Acme Sheets edits tabular sheets in a desktop and a web client. Synthetic record.',
    fields: {
      'ident.maker': { value: 'Acme Software', state: 'verified', as_of: '2026-03-01', claims: ['c-001'] },
      'ident.homepage': { value: 'https://acme.example/sheets', state: 'verified', as_of: '2026-03-01', claims: [] },
      'func.summary': { value: 'Edits tabular sheets with formulas', state: 'vendor-claim-unverified', as_of: '2026-03-01', claims: ['c-002'] },
      'func.formats': { value: ['csv', 'xlsx'], state: 'verified', as_of: '2026-03-01', claims: ['c-003'] },
      'run.os': { value: ['Windows', 'macOS'], state: 'vendor-claim-unverified', as_of: '2026-03-01', claims: ['c-003'] },
      'run.offline': { value: 'yes', state: 'user-observed', as_of: '2026-03-02', claims: [] },
      'cost.list_price': { value: null, state: 'not-published', as_of: '2026-03-01', claims: [], searched: ['"Acme Sheets" pricing'] },
    },
    assessments: {
      'next.step': { value: 'run-trial', rationale: 'Pricing is not published; a trial shows whether import speed holds.', based_on: ['c-002'], assessed_by: 'agent', assessed_on: '2026-03-01' },
    },
    claims: [
      { id: 'c-001', field: 'ident.maker', statement: 'Acme Sheets is published by Acme Software.', state: 'verified', source: 's-001', quote: 'Acme Sheets is a product of Acme Software.', confidence: 'high', as_of: '2026-03-01', perishable: false },
      { id: 'c-002', field: 'func.summary', statement: 'The product edits tabular sheets.', state: 'vendor-claim-unverified', source: 's-002', quote: 'Edit sheets in rows and columns.', confidence: 'medium', as_of: '2026-03-01', perishable: false },
      { id: 'c-003', field: 'func.formats', statement: 'The product reads and writes csv and xlsx files.', state: 'verified', source: 's-002', quote: 'Open and save .csv and .xlsx files on Windows and macOS.', confidence: 'high', as_of: '2026-03-01', perishable: true, verifier: { verdict: 'supported', note: 'Quote found in the cached page.' } },
    ],
    sources: [
      { id: 's-001', url: 'https://acme.example/legal/terms', title: 'Terms of service', publisher: 'Acme Software', source_type: 'legal-page', retrieved: '2026-03-01', published: 'unknown', access: 'public' },
      { id: 's-002', url: 'https://acme.example/docs', title: 'Documentation', publisher: 'Acme Software', source_type: 'docs-page', retrieved: '2026-03-01', published: '2026-02-01', access: 'public' },
    ],
    flags: [{ code: 'PRICE-NOT-LISTED', severity: 'info', text: 'No list price is published.', claims: [], fields: ['cost.list_price'] }],
    questions: [{ text: 'What is the price per seat for 10 seats?', field: 'cost.list_price' }],
    proposed: { status: 'evaluating' },
    run: { request_id: 'acme-sheets-20260301T120000Z', model: 'fixture-model', searches: 3, fetches: 2 },
  },
  'globex-grid': {
    id: 'globex-grid', form_version: '1.0.0', dossier_version: 1, generated_at: '2026-04-01T08:00:00Z',
    summary: 'Globex Grid is a web sheet editor. Synthetic record.',
    fields: {
      'ident.maker': { value: 'Globex Labs', state: 'verified', as_of: '2026-04-01', claims: ['c-001'] },
      'func.summary': { value: 'Edits tabular sheets in a browser', state: 'verified', as_of: '2026-04-01', claims: ['c-001'] },
      'func.formats': { value: ['csv'], state: 'conflicting', as_of: '2026-04-01', claims: ['c-001'] },
      'run.os': { value: [], state: 'not-found', as_of: '2026-04-01', claims: [], searched: ['"Globex Grid" system requirements'] },
      'cost.list_price': { value: { tier: 'Team', amount: 0, currency: 'USD', period: 'year' }, state: 'not-found', as_of: '2026-04-01', claims: [] },
    },
    assessments: {},
    claims: [
      { id: 'c-001', field: 'func.summary', statement: 'Globex Grid is a browser sheet editor by Globex Labs.', state: 'verified', source: 's-001', quote: 'Globex Grid by Globex Labs runs in your browser.', confidence: 'high', as_of: '2026-04-01', perishable: false },
    ],
    sources: [
      { id: 's-001', url: 'https://reviews.example/globex-grid', title: 'Globex Grid review', publisher: 'Example Reviews', source_type: 'review-site', retrieved: '2026-04-01', published: '2026-03-15', access: 'public' },
    ],
    flags: [{ code: 'SINGLE-SOURCE', severity: 'warn', text: 'Only one independent source was found.', claims: ['c-001'], fields: [] }],
    questions: [],
    proposed: {},
    run: { model: 'fixture-model', searches: 2, fetches: 1 },
  },
};

export const demoPendingBranch = 'eval/acme-pixel-queue-2026-05-03';

export const demoPendingDossier: Dossier = {
  id: 'acme-pixel-queue', form_version: '1.0.0', dossier_version: 1, generated_at: '2026-05-03T09:30:00Z',
  summary: 'Acme Pixel Queue schedules render jobs on other machines. Synthetic record.',
  fields: {
    'ident.maker': { value: 'Acme Software', state: 'verified', as_of: '2026-05-03', claims: ['c-001'] },
    'func.summary': { value: 'Schedules render jobs', state: 'vendor-claim-unverified', as_of: '2026-05-03', claims: ['c-001'] },
  },
  assessments: {
    'next.step': { value: 'ask-for-demo', rationale: 'Only vendor pages were found.', based_on: ['c-001'], assessed_by: 'agent', assessed_on: '2026-05-03' },
  },
  claims: [
    { id: 'c-001', field: 'func.summary', statement: 'The product schedules render jobs.', state: 'vendor-claim-unverified', source: 's-001', quote: 'Queue render jobs across machines.', confidence: 'medium', as_of: '2026-05-03', perishable: false },
  ],
  sources: [
    { id: 's-001', url: 'https://acme.example/pixel-queue', title: 'Pixel Queue', publisher: 'Acme Software', source_type: 'landing-page', retrieved: '2026-05-03', published: 'unknown', access: 'public' },
  ],
  flags: [{ code: 'SINGLE-SOURCE', severity: 'warn', text: 'No independent source was found.', claims: [], fields: [] }],
  questions: [{ text: 'Which renderers can the queue drive?' }],
  proposed: {
    status: 'evaluating',
    primary_subtype: 'render-queue',
    related: [{ product: 'globex-render', type: 'pairs_with', note: 'Queues jobs for a renderer' }],
    comparison_cells: {
      'render-pipeline': {
        Q1: { value: true, state: 'vendor-claim-unverified', source: 'acme-pixel-queue#c-001', statement: 'The product schedules render jobs.' },
        Q2: { value: 'Not stated', state: 'not-published', source: 'acme-pixel-queue#c-001' },
        Q9: { value: true, state: 'vendor-claim-unverified', source: 'acme-pixel-queue#c-001' },
      },
    },
  },
  run: { request_id: 'acme-pixel-queue-20260502T100000Z', model: 'fixture-model' },
};

/** A scored set: weights, requirements, one promised cell, one scenario and an unscored column. */
export const demoScorecard: Comparison = {
  id: 'sheet-editor-scorecard', title: 'Sheet editor scorecard', subtype: 'sheet-editor', status: 'active',
  products: ['acme-sheets', 'globex-grid', 'initech-tabulate'],
  scored_by: 'Evaluation panel', scored_on: '2026-04-20',
  scenarios: [{ id: 'with-promises', title: 'With vendor commitments', rule: 'promised' }],
  rows: [
    {
      id: 'S1', group: 'Tables', feature: 'Pivot tables', weight: 5, requirement: 'current', note: 'Used in every monthly report.',
      cells: {
        'acme-sheets': { value: 'Full pivot editor', state: 'user-observed', source: '2026-03-02-acme-sheets-demo-a1b2', score: 3 },
        'globex-grid': {
          value: 'Missing in 3.1', state: 'user-observed', source: '2026-04-10-globex-grid-trial-c3d4', score: 1, note: 'Grouping only; no pivots.',
          promised: { score: 3, basis: 'roadmap', ref: '2026-04-10-globex-grid-trial-c3d4', expected: '2026-Q4' },
        },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
    {
      id: 'S2', group: 'Tables', feature: 'Formula library', weight: 4, requirement: 'requested',
      cells: {
        'acme-sheets': { value: 'About 300 functions', state: 'vendor-claim-unverified', source: 'acme-sheets#c-002', score: 2 },
        'globex-grid': { value: 'About 250 functions', state: 'verified', source: 'https://reviews.example/globex-grid', score: 2 },
        'initech-tabulate': { value: 'Yes', state: 'user-observed' },
      },
    },
    {
      id: 'S3', group: 'Collaboration', feature: 'Shared editing', weight: 3, requirement: 'requested',
      cells: {
        'acme-sheets': { value: 'Lock per sheet', state: 'user-observed', score: 1 },
        'globex-grid': { value: 'Live co-editing', state: 'user-observed', score: 3 },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
    {
      id: 'S4', group: 'Files', feature: 'Import speed (10,000 rows)', weight: 5, requirement: 'elevated', note: 'Raised after the trial.',
      cells: {
        'acme-sheets': { value: '4 seconds', state: 'user-observed', source: '2026-03-02-acme-sheets-demo-a1b2', score: 3 },
        'globex-grid': { value: '9 seconds', state: 'user-observed', score: 2 },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
    {
      id: 'S5', group: 'Files', feature: 'Offline use', weight: 2, requirement: 'current',
      cells: {
        'acme-sheets': { value: true, state: 'user-observed', score: 3 },
        'globex-grid': { value: false, state: 'verified', score: 0 },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
    {
      id: 'S6', group: 'Administration', feature: 'Audit log', weight: 1, requirement: 'requested',
      cells: {
        'acme-sheets': { value: false, state: 'not-found', score: 0 },
        'globex-grid': { value: 'Export only', state: 'vendor-claim-unverified', score: 1 },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
    {
      id: 'S7', group: 'Administration', feature: 'Single sign-on', weight: 0, requirement: 'requested', note: 'Not needed yet.',
      cells: {
        'acme-sheets': { value: true, state: 'verified', score: 2 },
        'globex-grid': { value: true, state: 'verified', score: 2 },
        'initech-tabulate': { value: null, state: 'not-researched' },
      },
    },
  ],
};

/** An unscored set the pending evaluation proposes cells for (the product is not a column yet). */
export const demoRenderSet: Comparison = {
  id: 'render-pipeline', title: 'Render pipeline', subtype: 'render-queue', status: 'active',
  products: ['globex-render', 'initech-lumen'],
  rows: [
    { id: 'Q1', feature: 'Drives more than one renderer', cells: { 'globex-render': { value: false, state: 'verified' } } },
    { id: 'Q2', feature: 'Price per node', cells: {} },
    { feature: 'Runs jobs overnight', cells: {} },
  ],
};

export const demoIndex: RadarIndex = {
  index_schema: 1,
  built_from: 'demo-0',
  built_at: '2026-05-03T10:00:00Z',
  build_status: 'ok',
  errors: [],
  taxonomy: demoTaxonomy,
  form: demoForm,
  vendors: demoVendors,
  products: demoProducts,
  notes: demoNotes,
  captures: demoCaptures,
  comparisons: [
    {
      id: 'sheet-editors', title: 'Sheet editors', subtype: 'sheet-editor', status: 'active',
      products: ['acme-sheets', 'globex-grid', 'initech-tabulate'],
      rows: [
        {
          feature: 'Pivot tables', group: 'Tables',
          cells: {
            'acme-sheets': { value: true, state: 'user-observed', source: '2026-03-02-acme-sheets-demo-a1b2' },
            'globex-grid': { value: false, state: 'user-observed', source: '2026-04-10-globex-grid-trial-c3d4' },
            'initech-tabulate': { value: null, state: 'not-researched' },
          },
        },
        {
          feature: 'Reads csv', group: 'Files',
          cells: {
            'acme-sheets': { value: true, state: 'verified', source: 'acme-sheets#c-003' },
            'globex-grid': { value: true, state: 'verified', source: 'https://reviews.example/globex-grid' },
            'initech-tabulate': { value: true, state: 'verified' },
          },
        },
      ],
    },
    demoScorecard,
    demoRenderSet,
  ],
  eval_requests: [
    { id: 'acme-sheets-20260301T120000Z', product: 'acme-sheets', name: 'Acme Sheets', requested_at: '2026-03-01T12:00:00Z', requested_by: 'human', path: 'data/eval-requests/acme-sheets-20260301T120000Z.json', state: 'done' },
    { id: 'acme-pixel-queue-20260502T100000Z', product: 'acme-pixel-queue', name: 'Acme Pixel Queue', url: 'https://acme.example/pixel-queue', trigger_note: 'Seen in a webinar', requested_at: '2026-05-02T10:00:00Z', requested_by: 'human', path: 'data/eval-requests/acme-pixel-queue-20260502T100000Z.json', state: 'queued' },
    { id: 'acme-sheets-connector-20260503T080000Z', product: 'acme-sheets-connector', name: 'Acme Sheets Connector', requested_at: '2026-05-03T08:00:00Z', requested_by: 'batch', path: 'data/eval-requests/acme-sheets-connector-20260503T080000Z.json', state: 'queued' },
    { id: 'initech-tabulate-20260503T081000Z', product: 'initech-tabulate', name: 'Initech Tabulate', requested_at: '2026-05-03T08:10:00Z', requested_by: 'batch', path: 'data/eval-requests/initech-tabulate-20260503T081000Z.json', state: 'queued' },
  ],
  open_questions: demoOpenQuestions,
};

/** A product record as stored on main (without the fields the index build adds). */
export function demoProductRecord(id: string): Product {
  const found = demoProducts.find(p => p.id === id);
  if (!found) throw new Error(`no demo product ${id}`);
  const { type: _t, vendor_name: _v, relations_in: _r, note_ids: _n, comparison_ids: _c, evaluated_via: _ev, dossier: _d, eval: _e, updates: _u, capture_ids: _k, run_history: _h, ...record } = found;
  return record;
}

/**
 * A small merge plan (migration/merge-plan.json) in the shape the migration writes: a near duplicate,
 * an edition pair and a single-product entry that can only be declined.
 */
export const demoMergePlan: { kind: string; products: string[]; proposal: string; applied: boolean }[] = [
  { kind: 'near_duplicate', products: ['initech-tabulate', 'globex-grid'], proposal: 'Both records describe a web sheet editor; probably one product listed twice.', applied: false },
  { kind: 'not_software', products: ['acme-pixel-queue'], proposal: 'May be a service rather than software. Review the record.', applied: false },
  { kind: 'edition', products: ['acme-sheets', 'acme-sheets-connector'], proposal: 'The connector may be an edition of the editor.', applied: false },
];

/** Migration source rows -> product ids (the migration map), with invented row keys. */
export const demoMigrationMap: Record<string, { product: string }> = {
  'row-0001': { product: 'acme-sheets' },
  'row-0002': { product: 'globex-grid' },
  'row-0003': { product: 'initech-tabulate' },
};
