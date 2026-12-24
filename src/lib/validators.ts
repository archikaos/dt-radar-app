// Hand-written checks for the records the app writes. They mirror the data
// repository's JSON Schemas (product, vendor, note front matter, eval request).
// No schema compiler is used: the page's CSP forbids runtime code generation.
// Allowed enum values are read from the taxonomy that arrives with the index.

import { rubricOf } from './scorecard.ts';
import { SLUG_PATTERN } from './slug.ts';
import type { OpenQuestion, RunLogEntry, Taxonomy } from './types.ts';

const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const CREATED = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2}))?$/;
const DATE_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
const URL_PATTERN = /^https?:\/\/[^\s]+$/;
const CURRENCY = /^[A-Z]{3}$/;
const NOTE_ID = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z0-9]+)+$/;
const EVAL_REQUEST_ID = /^[a-z0-9]+(-[a-z0-9]+)*-[0-9]{8}T[0-9]{6}Z$/;
const CREATED_BY = ['human', 'agent', 'migration'];

type Rec = Record<string, unknown>;

export function isRecord(value: unknown): value is Rec {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** True for a real calendar date written yyyy-mm-dd. */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && URL_PATTERN.test(value);
}

class Checker {
  readonly errors: string[] = [];
  fail(at: string, message: string): void { this.errors.push(`${at}: ${message}`); }

  keys(at: string, value: Rec, required: string[], optional: string[] = []): void {
    for (const key of required) if (!(key in value)) this.fail(at, `missing "${key}"`);
    const known = new Set([...required, ...optional]);
    for (const key of Object.keys(value)) if (!known.has(key)) this.fail(at, `unknown property "${key}"`);
  }
  text(at: string, value: unknown, allowEmpty = false): value is string {
    if (typeof value !== 'string') { this.fail(at, 'must be text'); return false; }
    if (!allowEmpty && value.length === 0) { this.fail(at, 'must not be empty'); return false; }
    return true;
  }
  slug(at: string, value: unknown, max = 100): value is string {
    if (typeof value !== 'string' || !SLUG_PATTERN.test(value)) { this.fail(at, 'must be a kebab-case id'); return false; }
    if (value.length > max) { this.fail(at, `must be at most ${max} characters`); return false; }
    return true;
  }
  date(at: string, value: unknown): value is string {
    if (!isDate(value)) { this.fail(at, 'must be a date (yyyy-mm-dd)'); return false; }
    return true;
  }
  url(at: string, value: unknown): void {
    if (!isHttpUrl(value)) this.fail(at, 'must be an http or https URL without spaces');
  }
  oneOf(at: string, value: unknown, allowed: readonly string[], what: string): void {
    if (typeof value !== 'string' || !allowed.includes(value)) this.fail(at, `is not a known ${what}`);
  }
  list(at: string, value: unknown, unique: boolean, each: (item: unknown, at: string) => void): value is unknown[] {
    if (!Array.isArray(value)) { this.fail(at, 'must be a list'); return false; }
    value.forEach((item, i) => each(item, `${at}[${i}]`));
    if (unique) {
      const seen = new Set(value.map(item => JSON.stringify(item)));
      if (seen.size !== value.length) this.fail(at, 'must not repeat a value');
    }
    return true;
  }
  record(at: string, value: unknown): value is Rec {
    if (!isRecord(value)) { this.fail(at, 'must be an object'); return false; }
    return true;
  }
}

function enumOf(taxonomy: Taxonomy, name: string): string[] {
  return taxonomy.enums[name] ?? [];
}

export function subtypeIds(taxonomy: Taxonomy): Set<string> {
  return new Set(taxonomy.types.flatMap(type => type.subtypes.map(subtype => subtype.id)));
}

export function validateVendor(value: unknown): string[] {
  const c = new Checker();
  if (!c.record('vendor', value)) return c.errors;
  c.keys('vendor', value, ['id', 'name'], ['website', 'parent_company', 'resellers', 'notes', 'legacy']);
  if ('id' in value) c.slug('id', value.id);
  if ('name' in value) c.text('name', value.name);
  if ('website' in value) c.url('website', value.website);
  if ('parent_company' in value) c.text('parent_company', value.parent_company);
  if ('resellers' in value) c.list('resellers', value.resellers, true, (item, at) => { c.text(at, item); });
  if ('notes' in value) c.text('notes', value.notes, true);
  if ('legacy' in value) c.record('legacy', value.legacy);
  return c.errors;
}

const PRODUCT_REQUIRED = [
  'id', 'name', 'aliases', 'previous_names', 'vendor', 'primary_subtype', 'secondary_subtypes', 'status',
  'status_history', 'host_platforms', 'kind', 'origin', 'host_versions', 'license_model', 'offices', 'relations',
  'tags', 'created', 'created_by',
];
const PRODUCT_OPTIONAL = ['website', 'summary', 'cost', 'studios', 'adoption_scope', 'modalities', 'internal_owner', 'needs_review', 'legacy'];
export const SUMMARY_MAX = 300;

export interface ProductContext {
  taxonomy: Taxonomy;
  /** Known vendor ids, including one created in the same commit. Omit to skip the check. */
  vendorIds?: ReadonlySet<string>;
  /** Known product ids, for relation targets. Omit to skip the check. */
  productIds?: ReadonlySet<string>;
}

export function validateProduct(value: unknown, context: ProductContext): string[] {
  const c = new Checker();
  const { taxonomy } = context;
  if (!c.record('product', value)) return c.errors;
  c.keys('product', value, PRODUCT_REQUIRED, PRODUCT_OPTIONAL);
  const statuses = taxonomy.statuses.map(s => s.id);
  const subtypes = subtypeIds(taxonomy);
  const strings = (key: string) => {
    if (key in value) c.list(key, value[key], true, (item, at) => { c.text(at, item); });
  };
  const enumList = (key: string, enumName: string, what: string) => {
    if (key in value) c.list(key, value[key], true, (item, at) => c.oneOf(at, item, enumOf(taxonomy, enumName), what));
  };

  if ('id' in value) c.slug('id', value.id);
  if ('name' in value) c.text('name', value.name);
  if ('summary' in value && c.text('summary', value.summary) && value.summary.length > SUMMARY_MAX) {
    c.fail('summary', `must be at most ${SUMMARY_MAX} characters`);
  }
  strings('aliases');
  strings('previous_names');
  if ('vendor' in value && c.slug('vendor', value.vendor) && context.vendorIds && !context.vendorIds.has(value.vendor)) {
    c.fail('vendor', `vendor "${value.vendor}" does not exist`);
  }
  if ('website' in value) c.url('website', value.website);
  if ('primary_subtype' in value && c.slug('primary_subtype', value.primary_subtype) && !subtypes.has(value.primary_subtype)) {
    c.fail('primary_subtype', `"${value.primary_subtype}" is not a subtype in the taxonomy`);
  }
  if ('secondary_subtypes' in value) {
    c.list('secondary_subtypes', value.secondary_subtypes, true, (item, at) => {
      if (!c.slug(at, item)) return;
      if (!subtypes.has(item)) c.fail(at, `"${item}" is not a subtype in the taxonomy`);
      if (item === value.primary_subtype) c.fail(at, 'must not repeat the primary subtype');
    });
  }
  if ('status' in value) c.oneOf('status', value.status, statuses, 'status');

  if ('status_history' in value) {
    const history = value.status_history;
    const ok = c.list('status_history', history, false, (item, at) => {
      if (!c.record(at, item)) return;
      c.keys(at, item, ['date', 'from', 'to', 'reason'], ['ref']);
      if ('date' in item) c.date(`${at}.date`, item.date);
      if ('from' in item && item.from !== null) c.oneOf(`${at}.from`, item.from, statuses, 'status');
      if ('to' in item) c.oneOf(`${at}.to`, item.to, statuses, 'status');
      if ('reason' in item) c.text(`${at}.reason`, item.reason);
      if ('ref' in item) c.text(`${at}.ref`, item.ref);
    });
    if (ok) {
      const entries = (history as unknown[]).filter(isRecord);
      if (entries.length === 0) c.fail('status_history', 'needs at least one entry');
      entries.forEach((entry, i) => {
        const expected = i === 0 ? null : entries[i - 1]?.to;
        if (entry.from !== expected) {
          c.fail(`status_history[${i}].from`, i === 0 ? 'must be null for the first entry' : 'must equal the previous entry\'s "to"');
        }
      });
      const last = entries[entries.length - 1];
      if (last && 'status' in value && last.to !== value.status) c.fail('status', 'must equal the "to" of the last status_history entry');
    }
  }

  enumList('host_platforms', 'host_platform', 'host platform');
  if ('kind' in value) c.oneOf('kind', value.kind, enumOf(taxonomy, 'kind'), 'kind');
  if ('origin' in value) c.oneOf('origin', value.origin, enumOf(taxonomy, 'origin'), 'origin');
  strings('host_versions');
  if ('license_model' in value) c.oneOf('license_model', value.license_model, enumOf(taxonomy, 'license_model'), 'licence model');

  if ('cost' in value && c.record('cost', value.cost)) {
    const cost = value.cost;
    c.keys('cost', cost, ['amount', 'currency', 'unit', 'as_of'], ['note']);
    if ('amount' in cost && !(typeof cost.amount === 'number' && Number.isFinite(cost.amount) && cost.amount >= 0)) {
      c.fail('cost.amount', 'must be a number of 0 or more');
    }
    if ('currency' in cost && !(typeof cost.currency === 'string' && CURRENCY.test(cost.currency))) {
      c.fail('cost.currency', 'must be a three-letter currency code');
    }
    if ('unit' in cost) c.oneOf('cost.unit', cost.unit, enumOf(taxonomy, 'cost_unit'), 'cost unit');
    if ('as_of' in cost) c.date('cost.as_of', cost.as_of);
    if ('note' in cost) c.text('cost.note', cost.note, true);
  }

  enumList('offices', 'office', 'office');
  enumList('studios', 'studio', 'studio');
  if ('adoption_scope' in value) c.oneOf('adoption_scope', value.adoption_scope, enumOf(taxonomy, 'adoption_scope'), 'adoption scope');

  if ('modalities' in value && c.record('modalities', value.modalities)) {
    const modalities = value.modalities;
    c.keys('modalities', modalities, ['input', 'output']);
    for (const key of ['input', 'output']) {
      if (key in modalities) {
        c.list(`modalities.${key}`, modalities[key], true, (item, at) => c.oneOf(at, item, enumOf(taxonomy, 'modality'), 'modality'));
      }
    }
  }

  if ('relations' in value) {
    c.list('relations', value.relations, false, (item, at) => {
      if (!c.record(at, item)) return;
      c.keys(at, item, ['type', 'product'], ['note']);
      if ('type' in item) c.oneOf(`${at}.type`, item.type, enumOf(taxonomy, 'relation_type'), 'relation type');
      if ('product' in item && c.slug(`${at}.product`, item.product)) {
        if (item.product === value.id) c.fail(`${at}.product`, 'a product cannot relate to itself');
        else if (context.productIds && !context.productIds.has(item.product)) c.fail(`${at}.product`, `product "${item.product}" does not exist`);
      }
      if ('note' in item) c.text(`${at}.note`, item.note, true);
    });
  }

  if ('internal_owner' in value) c.text('internal_owner', value.internal_owner);
  strings('tags');
  strings('needs_review');
  if ('created' in value && !(typeof value.created === 'string' && CREATED.test(value.created))) {
    c.fail('created', 'must be a date or a timestamp');
  }
  if ('created_by' in value) c.oneOf('created_by', value.created_by, CREATED_BY, 'creator');
  if ('legacy' in value) c.record('legacy', value.legacy);
  return c.errors;
}

export interface NoteContext {
  taxonomy: Taxonomy;
  productIds?: ReadonlySet<string>;
}

export function validateNoteFrontMatter(value: unknown, context: NoteContext): string[] {
  const c = new Checker();
  if (!c.record('note', value)) return c.errors;
  c.keys('note', value,
    ['id', 'title', 'kind', 'date', 'products', 'attendees', 'created_by'],
    ['trial', 'findings', 'follow_ups', 'quoted_price', 'source']);

  if ('id' in value) {
    if (typeof value.id !== 'string' || !NOTE_ID.test(value.id)) c.fail('id', 'must be <yyyy-mm-dd>-<slug>-<suffix>');
    else if (value.id.length > 120) c.fail('id', 'must be at most 120 characters');
    else if (typeof value.date === 'string' && !value.id.startsWith(`${value.date}-`)) c.fail('id', 'must start with the note date');
  }
  if ('title' in value) c.text('title', value.title);
  if ('kind' in value) c.oneOf('kind', value.kind, enumOf(context.taxonomy, 'note_kind'), 'note kind');
  if ('date' in value) c.date('date', value.date);

  if ('products' in value) {
    const ok = c.list('products', value.products, false, (item, at) => {
      if (!c.record(at, item)) return;
      c.keys(at, item, ['id', 'relevance']);
      if ('id' in item && c.slug(`${at}.id`, item.id) && context.productIds && !context.productIds.has(item.id)) {
        c.fail(`${at}.id`, `product "${item.id}" does not exist`);
      }
      if ('relevance' in item) c.oneOf(`${at}.relevance`, item.relevance, ['primary', 'mentioned'], 'relevance');
    });
    if (ok) {
      const list = value.products as unknown[];
      if (list.length === 0) c.fail('products', 'choose at least one product');
      const ids = list.filter(isRecord).map(p => p.id);
      if (new Set(ids).size !== ids.length) c.fail('products', 'lists a product twice');
    }
  }
  if ('attendees' in value) c.list('attendees', value.attendees, false, (item, at) => { c.text(at, item); });

  if ('trial' in value && c.record('trial', value.trial)) {
    const trial = value.trial;
    c.keys('trial', trial, ['start'], ['end', 'version_tested', 'host_environment', 'outcome']);
    if ('start' in trial) c.date('trial.start', trial.start);
    if ('end' in trial && c.date('trial.end', trial.end) && isDate(trial.start) && trial.end < trial.start) {
      c.fail('trial.end', 'must not be before the start');
    }
    for (const key of ['version_tested', 'host_environment', 'outcome']) if (key in trial) c.text(`trial.${key}`, trial[key]);
  }
  if ('findings' in value) c.list('findings', value.findings, false, (item, at) => { c.text(at, item); });
  if ('follow_ups' in value) {
    c.list('follow_ups', value.follow_ups, false, (item, at) => {
      if (!c.record(at, item)) return;
      c.keys(at, item, ['text', 'done']);
      if ('text' in item) c.text(`${at}.text`, item.text);
      if ('done' in item && typeof item.done !== 'boolean') c.fail(`${at}.done`, 'must be true or false');
    });
  }
  if ('quoted_price' in value) c.text('quoted_price', value.quoted_price);
  if ('source' in value && c.record('source', value.source)) {
    const source = value.source;
    if ('url' in source) c.url('source.url', source.url);
  }
  if ('created_by' in value) c.oneOf('created_by', value.created_by, CREATED_BY, 'creator');
  return c.errors;
}

export function validateEvalRequest(value: unknown): string[] {
  const c = new Checker();
  if (!c.record('request', value)) return c.errors;
  c.keys('request', value, ['id', 'product', 'name', 'requested_at', 'requested_by'], ['url', 'trigger_note', 'answers', 'not_duplicate_of']);
  if ('answers' in value && (typeof value.answers !== 'string' || !EVAL_REQUEST_ID.test(value.answers))) c.fail('answers', 'must be a request id');
  if ('not_duplicate_of' in value) {
    if (c.list('not_duplicate_of', value.not_duplicate_of, true, (item, at) => { c.slug(at, item); })) {
      const ids = value.not_duplicate_of as unknown[];
      if (ids.length === 0 || ids.length > 8) c.fail('not_duplicate_of', 'must list 1 to 8 products');
      if (typeof value.product === 'string' && ids.includes(value.product)) c.fail('not_duplicate_of', 'must not list the product itself');
    }
  }
  if ('id' in value) {
    if (typeof value.id !== 'string' || !EVAL_REQUEST_ID.test(value.id)) c.fail('id', 'must be <product id>-<yyyymmddThhmmssZ>');
    else if (typeof value.product === 'string' && value.id.slice(0, -17) !== value.product) c.fail('id', 'must start with the product id');
  }
  if ('product' in value) c.slug('product', value.product);
  if ('name' in value) c.text('name', value.name);
  if ('url' in value) c.url('url', value.url);
  if ('trigger_note' in value) c.text('trigger_note', value.trigger_note, true);
  if ('requested_at' in value) {
    if (typeof value.requested_at !== 'string' || !DATE_TIME.test(value.requested_at) || Number.isNaN(Date.parse(value.requested_at))) {
      c.fail('requested_at', 'must be a timestamp');
    }
  }
  if ('requested_by' in value) c.text('requested_by', value.requested_by);
  return c.errors;
}

// ---------- captures and timelines ----------

const CAPTURE_ID = NOTE_ID;
const ENTRY_ID = /^u-[0-9]{3,}$/;
const IMPACT_TARGET = /^([a-z]+\.[a-z0-9_]+|comparison:[a-z0-9]+(-[a-z0-9]+)*\/[A-Za-z0-9_-]+)$/;
const IMPACT_EFFECTS = ['changes', 'contradicts', 'fills'];
const SENDER_ORG = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SLACK_TS = /^[0-9]+\.[0-9]+$/;
/** Schema enums, used when the taxonomy in the index does not list them. */
const CAPTURE_CHANNELS = ['slack', 'manual'];
const CAPTURE_ORIGINS = ['newsletter', 'vendor-email', 'chat', 'scratch', 'other'];
const CAPTURE_TRIAGE = ['pending', 'filed', 'no-updates', 'unmatched', 'failed', 'dismissed'];
const UPDATE_TYPES = ['release', 'feature', 'pricing', 'licensing', 'compatibility', 'ownership', 'security', 'deprecation', 'roadmap', 'contact', 'other'];
const UPDATE_STATES = ['vendor-claim', 'internal-note'];

export interface CaptureContext {
  taxonomy?: Taxonomy | null;
  /** When given, every product must be one of these. */
  productIds?: ReadonlySet<string>;
}

/** Front matter of data/captures/<yyyy>/<id>.md (capture.schema.json). */
export function validateCaptureFrontMatter(value: unknown, context: CaptureContext = {}): string[] {
  const c = new Checker();
  if (!c.record('capture', value)) return c.errors;
  c.keys('capture', value, ['id', 'date', 'received', 'channel', 'origin', 'subject', 'products', 'triage'], ['sender_org', 'slack_ts']);
  if ('id' in value) {
    if (typeof value.id !== 'string' || !CAPTURE_ID.test(value.id) || value.id.length > 120) c.fail('id', 'must be <yyyy-mm-dd>-<slug>-<4 characters>');
    else if (typeof value.date === 'string' && !value.id.startsWith(`${value.date}-`)) c.fail('id', 'must start with the capture date');
  }
  if ('date' in value) c.date('date', value.date);
  if ('received' in value) {
    if (typeof value.received !== 'string' || !DATE_TIME.test(value.received) || Number.isNaN(Date.parse(value.received))) c.fail('received', 'must be a timestamp');
  }
  if ('channel' in value) c.oneOf('channel', value.channel, CAPTURE_CHANNELS, 'channel');
  if ('origin' in value) c.oneOf('origin', value.origin, context.taxonomy ? orDefault(context.taxonomy, 'capture_origin', CAPTURE_ORIGINS) : CAPTURE_ORIGINS, 'origin');
  if ('subject' in value && c.text('subject', value.subject) && value.subject.length > 200) c.fail('subject', 'must be at most 200 characters');
  if ('sender_org' in value && (typeof value.sender_org !== 'string' || !SENDER_ORG.test(value.sender_org) || value.sender_org.length > 100)) c.fail('sender_org', 'must be a domain name');
  if ('slack_ts' in value && (typeof value.slack_ts !== 'string' || !SLACK_TS.test(value.slack_ts))) c.fail('slack_ts', 'must be a message timestamp');
  if ('products' in value) {
    c.list('products', value.products, true, (item, at) => {
      if (c.slug(at, item) && context.productIds && !context.productIds.has(item)) c.fail(at, `product "${item}" does not exist`);
    });
  }
  if ('triage' in value) c.oneOf('triage', value.triage, CAPTURE_TRIAGE, 'state');
  return c.errors;
}

const RUN_OUTCOMES = ['produced', 'accepted', 'awaiting-review', 'gate-failed', 'handed-over', 'high-flag-review', 'needs-human', 'no-evidence', 'failed', 'limit-paused', 'interrupted', 'superseded'];
const RUN_EVENTS = ['accepted', 'handed-over', 'retry-requested'];
const RUN_LANES = ['main', 'advanced', 'manual'];
const RUN_ENGINES = ['local', 'claude-code', 'api'];
const count = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * A run-log record from the index (run-log.schema.json). The app only reads these; a record that does
 * not have the fields the run history shows is left out rather than shown half.
 */
export function isRunLogEntry(value: unknown): value is RunLogEntry {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '') return false;
  if (value.kind === 'event') {
    return typeof value.event === 'string' && RUN_EVENTS.includes(value.event) && typeof value.at === 'string'
      && (value.by === 'queue' || value.by === 'person');
  }
  if (value.kind !== 'attempt') return false;
  const usage = value.usage;
  const calls = value.model_calls;
  const cost = value.cost;
  return typeof value.outcome === 'string' && RUN_OUTCOMES.includes(value.outcome)
    && typeof value.lane === 'string' && RUN_LANES.includes(value.lane)
    && typeof value.engine === 'string' && RUN_ENGINES.includes(value.engine)
    && typeof value.model === 'string' && typeof value.started === 'string' && typeof value.ended === 'string'
    && count(value.minutes) && count(value.attempt)
    && isRecord(usage) && count(usage.searches) && count(usage.search_limit) && count(usage.fetches) && count(usage.fetch_limit) && count(usage.registry_lookups)
    && isRecord(calls) && count(calls.total) && count(calls.failed) && isRecord(calls.by_step)
    && isRecord(cost) && (cost.billing === 'local' || cost.billing === 'subscription' || cost.billing === 'api')
    && isRecord(value.privacy_refusals);
}

const QUESTION_KINDS = ['duplicate', 'no-page', 'ambiguous', 'other'];

/** An entry of the index's open_questions, as far as the Review queue relies on it. */
export function isOpenQuestion(value: unknown): value is OpenQuestion {
  return isRecord(value) && typeof value.product === 'string' && SLUG_PATTERN.test(value.product)
    && typeof value.request_id === 'string' && EVAL_REQUEST_ID.test(value.request_id)
    && typeof value.attempt_id === 'string' && typeof value.asked === 'string'
    && typeof value.lane === 'string' && RUN_LANES.includes(value.lane)
    && typeof value.engine === 'string' && RUN_ENGINES.includes(value.engine)
    && typeof value.kind === 'string' && QUESTION_KINDS.includes(value.kind)
    && typeof value.text === 'string' && value.text !== '' && Array.isArray(value.candidates);
}

/** data/updates/<product-id>.json (updates.schema.json). */
export function validateUpdatesFile(value: unknown, context: { taxonomy?: Taxonomy | null } = {}): string[] {
  const c = new Checker();
  if (!c.record('updates', value)) return c.errors;
  c.keys('updates', value, ['id', 'entries']);
  if ('id' in value) c.slug('id', value.id);
  const types = context.taxonomy ? orDefault(context.taxonomy, 'update_type', UPDATE_TYPES) : UPDATE_TYPES;
  const seen = new Set<string>();
  if ('entries' in value) {
    c.list('entries', value.entries, false, (entry, at) => {
      if (!c.record(at, entry)) return;
      c.keys(at, entry, ['id', 'date', 'recorded', 'type', 'statement', 'quote', 'capture', 'state'], ['version', 'promised', 'retracted', 'impact']);
      if ('id' in entry) {
        if (typeof entry.id !== 'string' || !ENTRY_ID.test(entry.id)) c.fail(`${at}.id`, 'must be u-<number>');
        else if (seen.has(entry.id)) c.fail(`${at}.id`, `duplicate entry id "${entry.id}"`);
        else seen.add(entry.id);
      }
      if ('date' in entry) c.date(`${at}.date`, entry.date);
      if ('recorded' in entry) c.date(`${at}.recorded`, entry.recorded);
      if ('type' in entry) c.oneOf(`${at}.type`, entry.type, types, 'update type');
      if ('statement' in entry && c.text(`${at}.statement`, entry.statement) && entry.statement.length > 300) c.fail(`${at}.statement`, 'must be at most 300 characters');
      if ('quote' in entry && c.text(`${at}.quote`, entry.quote) && (entry.quote.length < 8 || entry.quote.length > 300)) c.fail(`${at}.quote`, 'must be 8 to 300 characters');
      if ('capture' in entry && (typeof entry.capture !== 'string' || !CAPTURE_ID.test(entry.capture) || entry.capture.length > 120)) c.fail(`${at}.capture`, 'must be a capture id');
      if ('version' in entry && c.text(`${at}.version`, entry.version) && entry.version.length > 40) c.fail(`${at}.version`, 'must be at most 40 characters');
      if ('promised' in entry && entry.promised !== true) c.fail(`${at}.promised`, 'must be true when present');
      if ('state' in entry) c.oneOf(`${at}.state`, entry.state, UPDATE_STATES, 'state');
      if ('retracted' in entry && c.record(`${at}.retracted`, entry.retracted)) {
        const retracted = entry.retracted;
        c.keys(`${at}.retracted`, retracted, ['on', 'reason']);
        if ('on' in retracted) c.date(`${at}.retracted.on`, retracted.on);
        if ('reason' in retracted && c.text(`${at}.retracted.reason`, retracted.reason) && retracted.reason.length > 200) c.fail(`${at}.retracted.reason`, 'must be at most 200 characters');
      }
      if ('impact' in entry && c.record(`${at}.impact`, entry.impact)) {
        const impact = entry.impact;
        c.keys(`${at}.impact`, impact, ['checked', 'targets'], ['dossier_version']);
        if ('checked' in impact) c.date(`${at}.impact.checked`, impact.checked);
        if ('dossier_version' in impact && (typeof impact.dossier_version !== 'number' || !Number.isInteger(impact.dossier_version) || impact.dossier_version < 1)) c.fail(`${at}.impact.dossier_version`, 'must be a positive whole number');
        if ('targets' in impact) {
          c.list(`${at}.impact.targets`, impact.targets, false, (target, tat) => {
            if (!c.record(tat, target)) return;
            c.keys(tat, target, ['target', 'label', 'effect', 'was'], ['note']);
            if ('target' in target && (typeof target.target !== 'string' || !IMPACT_TARGET.test(target.target) || target.target.length > 200)) c.fail(`${tat}.target`, 'must be a field id or comparison:<id>/<row>');
            if ('label' in target && c.text(`${tat}.label`, target.label) && target.label.length > 160) c.fail(`${tat}.label`, 'must be at most 160 characters');
            if ('effect' in target) c.oneOf(`${tat}.effect`, target.effect, IMPACT_EFFECTS, 'effect');
            if ('was' in target && (typeof target.was !== 'string' || target.was.length > 200)) c.fail(`${tat}.was`, 'must be text of at most 200 characters');
            if ('note' in target && c.text(`${tat}.note`, target.note) && target.note.length > 200) c.fail(`${tat}.note`, 'must be at most 200 characters');
          });
        }
      }
    });
  }
  return c.errors;
}

// ---------- comparison sets ----------

const ROW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Schema enums, used when the taxonomy in the index does not list them. */
const CLAIM_STATES = ['verified', 'vendor-claim-unverified', 'not-found', 'not-published', 'not-applicable', 'conflicting', 'user-observed', 'not-researched', 'superseded'];
const REQUIREMENTS = ['current', 'requested', 'elevated'];
const PROMISE_BASES = ['contract', 'roadmap', 'beta'];
const SET_STATUSES = ['active', 'archived'];
const SCENARIO_RULES = ['promised'];

const orDefault = (taxonomy: Taxonomy, name: string, fallback: string[]) => {
  const values = enumOf(taxonomy, name);
  return values.length > 0 ? values : fallback;
};
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Allowed values for comparison-set fields: from the taxonomy, else the schema's lists. */
export function comparisonEnums(taxonomy: Taxonomy | null): { states: string[]; requirements: string[]; bases: string[]; statuses: string[] } {
  const from = (name: string, fallback: string[]) => (taxonomy ? orDefault(taxonomy, name, fallback) : fallback);
  return { states: from('claim_state', CLAIM_STATES), requirements: from('requirement', REQUIREMENTS), bases: from('promise_basis', PROMISE_BASES), statuses: SET_STATUSES };
}

export interface ComparisonContext {
  taxonomy: Taxonomy;
  /** Known product ids. Omit to skip the check. */
  productIds?: ReadonlySet<string>;
}

/**
 * The comparison schema plus the data repository's comparison rules: scores on the rubric, no score
 * on a not-researched cell, every row weighted once one is, a promise above a delivered score,
 * unique row and scenario ids.
 */
export function validateComparison(value: unknown, context: ComparisonContext): string[] {
  const c = new Checker();
  const { taxonomy } = context;
  if (!c.record('comparison', value)) return c.errors;
  c.keys('comparison', value, ['id', 'title', 'subtype', 'products', 'status', 'rows'], ['rubric', 'scored_by', 'scored_on', 'scenarios', 'notes']);
  if ('id' in value) c.slug('id', value.id);
  if ('title' in value) c.text('title', value.title);
  if ('subtype' in value && c.slug('subtype', value.subtype) && !subtypeIds(taxonomy).has(value.subtype)) {
    c.fail('subtype', `"${value.subtype}" is not a subtype in the taxonomy`);
  }
  const columns = new Set<string>();
  if ('products' in value && c.list('products', value.products, true, (item, at) => {
    if (!c.slug(at, item)) return;
    columns.add(item);
    if (context.productIds && !context.productIds.has(item)) c.fail(at, `product "${item}" does not exist`);
  })) {
    if ((value.products as unknown[]).length < 2) c.fail('products', 'choose at least two products');
  }
  if ('status' in value) c.oneOf('status', value.status, SET_STATUSES, 'set status');

  let rubricOk = true;
  if ('rubric' in value && c.list('rubric', value.rubric, false, (item, at) => {
    if (!c.record(at, item)) { rubricOk = false; return; }
    c.keys(at, item, ['score', 'label']);
    if (!isInt(item.score, 0, 10)) { c.fail(`${at}.score`, 'must be a whole number from 0 to 10'); rubricOk = false; }
    if ('label' in item) c.text(`${at}.label`, item.label);
  })) {
    const steps = value.rubric as unknown[];
    if (steps.length < 2) c.fail('rubric', 'needs at least two steps');
    const scores = steps.filter(isRecord).map(step => step.score as number);
    if (rubricOk && scores.some((v, i) => i > 0 && v <= (scores[i - 1] as number))) c.fail('rubric', 'scores must be unique and ascending');
  }
  const rubric = rubricOf(rubricOk && Array.isArray(value.rubric) ? { rubric: value.rubric as never } : {}, taxonomy);
  const scale = new Set(rubric.map(step => step.score));
  const scaleText = [...scale].join(', ');

  if ('scored_by' in value) c.text('scored_by', value.scored_by);
  if ('scored_on' in value) c.date('scored_on', value.scored_on);
  if ('notes' in value) c.text('notes', value.notes, true);

  if ('scenarios' in value) {
    const seen = new Set<string>();
    c.list('scenarios', value.scenarios, false, (item, at) => {
      if (!c.record(at, item)) return;
      c.keys(at, item, ['id', 'title', 'rule']);
      if ('id' in item && c.slug(`${at}.id`, item.id, 60)) {
        if (seen.has(item.id)) c.fail(`${at}.id`, `duplicate scenario id "${item.id}"`);
        seen.add(item.id);
      }
      if ('title' in item) c.text(`${at}.title`, item.title);
      if ('rule' in item) c.oneOf(`${at}.rule`, item.rule, SCENARIO_RULES, 'scenario rule');
    });
  }

  if ('rows' in value && Array.isArray(value.rows)) {
    const rows = value.rows as unknown[];
    const weighted = rows.some(row => isRecord(row) && row.weight !== undefined);
    const rowIds = new Set<string>();
    const states = orDefault(taxonomy, 'claim_state', CLAIM_STATES);
    const requirements = orDefault(taxonomy, 'requirement', REQUIREMENTS);
    const bases = orDefault(taxonomy, 'promise_basis', PROMISE_BASES);
    rows.forEach((row, i) => {
      if (!c.record(`rows[${i}]`, row)) return;
      const at = `rows[${i}]${typeof row.feature === 'string' && row.feature !== '' ? ` ("${row.feature}")` : ''}`;
      c.keys(at, row, ['feature', 'cells'], ['id', 'group', 'weight', 'requirement', 'note']);
      if ('feature' in row) c.text(`${at}.feature`, row.feature);
      if ('id' in row) {
        if (typeof row.id !== 'string' || !ROW_ID.test(row.id) || row.id.length > 20) c.fail(`${at}.id`, 'must be a short key of letters, digits, ".", "_" or "-" (at most 20)');
        else if (rowIds.has(row.id)) c.fail(`${at}.id`, `duplicate row id "${row.id}"`);
        else rowIds.add(row.id);
      }
      if ('group' in row) c.text(`${at}.group`, row.group);
      if ('note' in row) c.text(`${at}.note`, row.note);
      if ('weight' in row && !isInt(row.weight, 0, 5)) c.fail(`${at}.weight`, 'must be a whole number from 0 to 5');
      if (weighted && row.weight === undefined) c.fail(`${at}.weight`, 'is missing (every row needs a weight once one row has one)');
      if ('requirement' in row) c.oneOf(`${at}.requirement`, row.requirement, requirements, 'requirement');
      if (!('cells' in row) || !c.record(`${at}.cells`, row.cells)) return;
      for (const [key, cell] of Object.entries(row.cells)) {
        const where = `${at}: cell "${key}"`;
        if (!columns.has(key)) c.fail(where, "is not one of the comparison's products");
        if (!c.record(where, cell)) continue;
        c.keys(where, cell, ['value', 'state'], ['source', 'score', 'note', 'promised']);
        if ('value' in cell && !(cell.value === null || ['string', 'number', 'boolean'].includes(typeof cell.value))) c.fail(`${where} value`, 'must be text, a number, true/false or empty');
        if ('state' in cell) c.oneOf(`${where} state`, cell.state, states, 'evidence state');
        if ('source' in cell) c.text(`${where} source`, cell.source);
        if ('note' in cell) c.text(`${where} note`, cell.note);
        if ('score' in cell) {
          if (!isInt(cell.score, 0, 10)) c.fail(`${where} score`, 'must be a whole number from 0 to 10');
          else if (!scale.has(cell.score)) c.fail(`${where} score`, `${cell.score} is not on the rubric (${scaleText})`);
          if (cell.state === 'not-researched') c.fail(`${where} score`, 'is set but the state is not-researched; remove the score or record what was observed');
        }
        if ('promised' in cell && c.record(`${where} promised`, cell.promised)) {
          const promised = cell.promised;
          c.keys(`${where} promised`, promised, ['score', 'basis'], ['ref', 'expected']);
          if (!isInt(promised.score, 0, 10)) c.fail(`${where} promised score`, 'must be a whole number from 0 to 10');
          else {
            if (!scale.has(promised.score)) c.fail(`${where} promised score`, `${promised.score} is not on the rubric (${scaleText})`);
            if (cell.score === undefined) c.fail(`${where} promised score`, 'needs a delivered score');
            else if (typeof cell.score === 'number' && promised.score <= cell.score) c.fail(`${where} promised score`, `${promised.score} must be higher than the delivered score ${cell.score}`);
          }
          if ('basis' in promised) c.oneOf(`${where} promised basis`, promised.basis, bases, 'promise basis');
          if ('ref' in promised) c.text(`${where} promised ref`, promised.ref);
          if ('expected' in promised) c.text(`${where} promised expected`, promised.expected);
        }
      }
    });
  } else if ('rows' in value) {
    c.fail('rows', 'must be a list');
  }
  return c.errors;
}

/** Points the data repository reports as warnings: they do not block a save. */
export function comparisonWarnings(value: { rows: { id?: string; weight?: number; cells: Record<string, { score?: number; promised?: unknown }> }[]; scenarios?: { id: string; rule: string }[] }): string[] {
  const out: string[] = [];
  const weighted = value.rows.some(row => row.weight !== undefined);
  const cells = value.rows.flatMap(row => Object.values(row.cells));
  const scored = cells.some(cell => cell.score !== undefined);
  const promised = cells.some(cell => cell.promised !== undefined);
  if ((weighted || scored) && value.rows.some(row => row.id === undefined)) out.push('Scored set: give every row an id so evaluation proposals can refer to it.');
  for (const scenario of value.scenarios ?? []) {
    if (scenario.rule === 'promised' && !promised) out.push(`Scenario "${scenario.id}" counts promised scores, but no cell has one.`);
  }
  return out;
}
