// Hand-written checks for the records the app writes. They mirror the data
// repository's JSON Schemas (product, vendor, note front matter, eval request).
// No schema compiler is used: the page's CSP forbids runtime code generation.
// Allowed enum values are read from the taxonomy that arrives with the index.

import { SLUG_PATTERN } from './slug.ts';
import type { Taxonomy } from './types.ts';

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
const PRODUCT_OPTIONAL = ['website', 'cost', 'modalities', 'internal_owner', 'needs_review', 'legacy'];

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
  c.keys('request', value, ['id', 'product', 'name', 'requested_at', 'requested_by'], ['url', 'trigger_note']);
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
