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
}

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
  dossier: DossierSummary | null;
  eval: EvalState;
}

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

export interface ComparisonCell { value: string | number | boolean | null; state: string; source?: string }
export interface Comparison {
  id: string;
  title: string;
  subtype: string;
  products: string[];
  status: 'active' | 'archived' | string;
  rows: { feature: string; group?: string; cells: Record<string, ComparisonCell> }[];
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
}
