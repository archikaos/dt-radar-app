// Shapes of the records the app reads from the index and writes to the data
// repository. Enum-like values (statuses, kinds, platforms...) are plain strings:
// their allowed values come from the taxonomy inside the index at runtime.

export interface Subtype { id: string; label: string; rule?: string; comparable: boolean }
export interface ProductType { id: string; label: string; subtypes: Subtype[] }
export type StatusGroup = 'pipeline' | 'in_use' | 'closed';
export interface StatusDef { id: string; label: string; meaning?: string; group: StatusGroup | string }
export interface Taxonomy {
  version?: number;
  types: ProductType[];
  statuses: StatusDef[];
  enums: Record<string, string[]>;
  /** Default score scale for comparison sets that carry no rubric of their own. */
  scoring?: { rubric: RubricStep[] };
}

export interface RubricStep { score: number; label: string }

export interface Vendor {
  id: string;
  name: string;
  website?: string;
  parent_company?: string;
  resellers?: string[];
  notes?: string;
  legacy?: Record<string, unknown>;
}

export interface StatusChange { date: string; from: string | null; to: string; reason: string; ref?: string }
export interface Relation { type: string; product: string; note?: string }
export interface Cost { amount: number; currency: string; unit: string; as_of: string; note?: string }

export interface Product {
  id: string;
  name: string;
  /** Human-written description of what the product does (at most 300 characters). */
  summary?: string;
  aliases: string[];
  previous_names: string[];
  vendor: string;
  website?: string;
  primary_subtype: string;
  secondary_subtypes: string[];
  status: string;
  status_history: StatusChange[];
  host_platforms: string[];
  kind: string;
  origin: string;
  host_versions: string[];
  license_model: string;
  cost?: Cost;
  offices: string[];
  /** Market-sector studios the product serves; values from taxonomy enums.studio. */
  studios?: string[];
  /** How widely the product must be adopted to deliver value; taxonomy enums.adoption_scope. */
  adoption_scope?: string;
  modalities?: { input: string[]; output: string[] };
  relations: Relation[];
  internal_owner?: string;
  tags: string[];
  needs_review?: string[];
  created: string;
  created_by: string;
  legacy?: Record<string, unknown>;
}

export interface DossierSummary {
  dossier_version: number | null;
  generated_at: string | null;
  summary: string | null;
  counts: Record<string, number>;
  flags: number;
  proposed: Proposed | null;
}

export type EvalState = 'none' | 'queued' | 'done';

export interface IndexProduct extends Product {
  type: string | null;
  vendor_name: string | null;
  relations_in: Relation[];
  note_ids: string[];
  comparison_ids: string[];
  /** Kinds of the evaluation notes primarily about the product (derived by the index build). */
  evaluated_via: string[];
  dossier: DossierSummary | null;
  eval: EvalState;
  /** The product's timeline (data/updates/<id>.json), newest first, retracted entries included. Empty in an older index. */
  updates: UpdateEntry[];
  /** Captures filed under the product, newest first. Empty in an older index. */
  capture_ids: string[];
  /** Evaluation attempts, hand-overs and accepts, oldest first (data/run-log/<id>.json joined with the dossier's history). Empty in an older index. */
  run_history: RunLogEntry[];
}

export type RunLane = 'main' | 'advanced' | 'manual';
export type RunEngine = 'local' | 'claude-code' | 'api';

/** One evaluation attempt (run-log.schema.json, run_attempt). Counts only. */
export interface RunAttempt {
  kind: 'attempt';
  id: string;
  request_id: string | null;
  attempt: number;
  lane: RunLane;
  engine: RunEngine;
  model: string;
  started: string;
  ended: string;
  minutes: number;
  usage: { searches: number; search_limit: number; fetches: number; fetch_limit: number; registry_lookups: number; budget_exhausted: boolean };
  model_calls: { total: number; failed: number; by_step: Record<string, number> };
  tokens: { input: number; output: number } | null;
  cost: { billing: 'local' | 'subscription' | 'api'; usd?: number; notional_usd?: number };
  privacy_refusals: { queries: number; prompts: number };
  /** produced | accepted | awaiting-review | gate-failed | handed-over | high-flag-review | needs-human | no-evidence | failed | limit-paused | interrupted | superseded */
  outcome: string;
  reason?: string;
  /** For needs-human after a question: its kind and what it is about. */
  question?: RunQuestion;
  branch?: string | null;
  dossier_version?: number | null;
  reconstructed?: boolean;
}

/** duplicate | no-page | ambiguous | other */
export type QuestionKind = 'duplicate' | 'no-page' | 'ambiguous' | 'other';
export interface QuestionCandidate { id?: string; name?: string; url?: string }
export interface RunQuestion { kind: QuestionKind; text: string; candidates?: QuestionCandidate[] }

/** A run that stopped with a question and waits for an answer (index open_questions). */
export interface OpenQuestion {
  product: string;
  request_id: string;
  attempt_id: string;
  asked: string;
  lane: RunLane;
  engine: RunEngine;
  model: string;
  kind: QuestionKind;
  text: string;
  candidates: QuestionCandidate[];
}

/** An accept by a person, a hand-over (queue --advance) or a retry request (run-log.schema.json, run_event). */
export interface RunEvent {
  kind: 'event';
  id: string;
  /** accepted | handed-over | retry-requested */
  event: string;
  at: string;
  request_id: string | null;
  by: 'queue' | 'person';
  to?: RunLane;
  dossier_version?: number | null;
  note?: string;
  reconstructed?: boolean;
}

export type RunLogEntry = RunAttempt | RunEvent;

export interface NoteFrontMatter {
  id: string;
  title: string;
  kind: string;
  date: string;
  products: { id: string; relevance: 'primary' | 'mentioned' }[];
  attendees: string[];
  trial?: { start: string; end?: string; version_tested?: string; host_environment?: string; outcome?: string };
  findings?: string[];
  follow_ups?: { text: string; done: boolean }[];
  quoted_price?: string;
  source?: { url?: string; [key: string]: unknown };
  created_by: string;
}
export interface IndexNote extends NoteFrontMatter { path: string; excerpt: string }

/** Front matter of data/captures/<yyyy>/<id>.md: one piece of information as it was received. */
export interface CaptureFrontMatter {
  id: string;
  date: string;
  received: string;
  /** How it arrived: slack | manual. */
  channel: string;
  /** newsletter | vendor-email | chat | scratch | other (taxonomy enums.capture_origin). */
  origin: string;
  subject: string;
  sender_org?: string;
  slack_ts?: string;
  products: string[];
  /** pending | filed | no-updates | unmatched | failed | dismissed. */
  triage: string;
}
export interface IndexCapture extends CaptureFrontMatter { path: string; excerpt: string }

/** One dated statement on a product's timeline, extracted from a capture. */
export interface UpdateEntry {
  id: string;
  date: string;
  recorded: string;
  /** release | feature | pricing | ... (taxonomy enums.update_type). */
  type: string;
  statement: string;
  /** Verbatim passage of the capture text. */
  quote: string;
  /** Id of the capture the entry was extracted from. */
  capture: string;
  version?: string;
  /** Announced for the future; not a feature of the product yet. */
  promised?: true;
  /** vendor-claim | internal-note. */
  state: string;
  retracted?: { on: string; reason: string };
  /** What the entry may change in the evaluation, checked when it was filed. */
  impact?: UpdateImpact;
}
/** One value of the dossier or of a scorecard that a timeline entry may change. */
export interface UpdateImpactTarget {
  /** A dossier field id, or comparison:<comparison id>/<row key>. */
  target: string;
  label: string;
  /** changes | contradicts | fills */
  effect: string;
  /** The value when the entry was filed. */
  was: string;
  note?: string;
}
export interface UpdateImpact {
  checked: string;
  dossier_version?: number;
  targets: UpdateImpactTarget[];
}
/** data/updates/<product-id>.json */
export interface UpdatesFile { id: string; entries: UpdateEntry[] }

export interface PromisedScore {
  score: number;
  /** contract | roadmap | beta (taxonomy enums.promise_basis). */
  basis: string;
  ref?: string;
  expected?: string;
}
export interface ComparisonCell {
  value: string | number | boolean | null;
  state: string;
  source?: string;
  /** Delivered capability on the set rubric. Set by a person, never by the agent. */
  score?: number;
  note?: string;
  promised?: PromisedScore;
}
export interface ComparisonRow {
  /** Short stable key (A1, LM5), unique within the set. */
  id?: string;
  feature: string;
  group?: string;
  /** 0 (not needed) to 5 (essential). */
  weight?: number;
  /** current | requested | elevated (taxonomy enums.requirement). */
  requirement?: string;
  note?: string;
  cells: Record<string, ComparisonCell>;
}
export interface Scenario { id: string; title: string; rule: 'promised' | string }
export interface Comparison {
  id: string;
  title: string;
  subtype: string;
  products: string[];
  status: 'active' | 'archived' | string;
  rubric?: RubricStep[];
  scored_by?: string;
  scored_on?: string;
  scenarios?: Scenario[];
  rows: ComparisonRow[];
  notes?: string;
}

export interface EvalRequest {
  id: string;
  product: string;
  name: string;
  url?: string;
  trigger_note?: string;
  requested_at: string;
  requested_by: string;
  /** An answer to a question: the id of the request whose run asked it. */
  answers?: string;
  /** Part of an answer: products this one is not a duplicate of. */
  not_duplicate_of?: string[];
}
export interface IndexEvalRequest extends EvalRequest { path: string; state: 'queued' | 'done' | string }

export interface Issue { path: string; message: string }

// --- evaluation form (embedded in the index as `form`) ---

export interface FormField {
  id: string;
  label: string;
  type?: string;
  required?: boolean;
  comparable?: boolean;
  /** Set when the value lives in a top-level dossier array (flags, questions) instead of fields. */
  dossier_path?: string;
  [key: string]: unknown;
}
export interface FormSection {
  id: string;
  key?: string;
  label: string;
  class?: string;
  required?: boolean;
  intro?: string;
  fields: FormField[];
}
export interface EvalForm {
  form_version?: string;
  flag_codes?: { code: string; default_severity?: string; meaning?: string }[];
  sections: FormSection[];
}

// --- dossier ---

export interface FieldValue { value: unknown; state: string; as_of: string | null; claims: string[]; searched?: string[] }
export interface Assessment { value: unknown; rationale: string; based_on: string[]; assessed_by?: string; assessed_on?: string }
export interface Claim {
  id: string;
  field: string;
  statement: string;
  state: string;
  source: string;
  quote: string;
  confidence?: string;
  as_of?: string | null;
  perishable?: boolean;
  recheck_after?: string;
  verifier?: { verdict: string; note: string };
}
export interface Source {
  id: string;
  url: string;
  title: string;
  publisher?: string;
  source_type: string;
  retrieved: string;
  published?: string;
  access?: string;
}
export interface Flag { code: string; severity: string; text: string; claims: string[]; fields: string[] }
export interface Question { text: string; field?: string }
export interface Proposed {
  status?: string;
  primary_subtype?: string;
  secondary_subtypes?: string[];
  related?: { product: string; type: string; note?: string }[];
  vendor?: { id: string; name: string; url?: string };
  /** Evidence for comparison-set cells: set id -> row id -> cell. Never carries a score. */
  comparison_cells?: Record<string, Record<string, ProposedCell>>;
}
export interface ProposedCell {
  value: string | number | boolean | null;
  state: string;
  /** "<product id>#c-001" */
  source: string;
  statement?: string;
}
export interface Dossier {
  id: string;
  form_version?: string;
  dossier_version?: number;
  generated_at?: string;
  summary?: string;
  fields: Record<string, FieldValue>;
  assessments: Record<string, Assessment>;
  claims: Claim[];
  sources: Source[];
  flags: Flag[];
  questions: Question[];
  proposed: Proposed;
  run?: Record<string, unknown>;
}

export interface RadarIndex {
  index_schema: number;
  built_from: string;
  built_at: string;
  build_status: 'ok' | 'errors' | string;
  errors: Issue[];
  taxonomy: Taxonomy | null;
  form: EvalForm | null;
  vendors: Vendor[];
  products: IndexProduct[];
  notes: IndexNote[];
  comparisons: Comparison[];
  eval_requests: IndexEvalRequest[];
  /** Every capture, newest first. Empty in an older index. */
  captures: IndexCapture[];
  /** Runs that stopped with a question, newest first. Empty in an older index. */
  open_questions: OpenQuestion[];
}
