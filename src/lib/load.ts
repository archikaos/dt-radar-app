// Reading the index and dossiers, with the checks that keep odd data from
// reaching the screens.

import { config, paths } from '../config.ts';
import { RepoError } from './client.ts';
import { safeHttpUrl } from './markdown.ts';
import { SLUG_PATTERN } from './slug.ts';
import type { RepoClient } from './client.ts';
import type { Dossier, RadarIndex, Taxonomy } from './types.ts';
import { isOpenQuestion, isRecord, isRunLogEntry } from './validators.ts';

export class LoadError extends Error {}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

function normalizeTaxonomy(raw: unknown): Taxonomy | null {
  if (!isRecord(raw) || !Array.isArray(raw.types) || !Array.isArray(raw.statuses)) return null;
  const enums: Record<string, string[]> = {};
  if (isRecord(raw.enums)) {
    for (const [key, values] of Object.entries(raw.enums)) enums[key] = list<unknown>(values).filter(v => typeof v === 'string') as string[];
  }
  return {
    ...(typeof raw.version === 'number' ? { version: raw.version } : {}),
    types: list<Record<string, unknown>>(raw.types).filter(isRecord).map(type => ({
      id: text(type.id),
      label: text(type.label, text(type.id)),
      subtypes: list<Record<string, unknown>>(type.subtypes).filter(isRecord).map(subtype => ({
        id: text(subtype.id),
        label: text(subtype.label, text(subtype.id)),
        rule: text(subtype.rule),
        comparable: subtype.comparable === true,
      })),
    })),
    statuses: list<Record<string, unknown>>(raw.statuses).filter(isRecord).map(status => ({
      id: text(status.id),
      label: text(status.label, text(status.id)),
      meaning: text(status.meaning),
      group: text(status.group, 'pipeline'),
    })),
    enums,
    ...(scoring(raw.scoring) ? { scoring: scoring(raw.scoring) as NonNullable<Taxonomy['scoring']> } : {}),
  };
}

function scoring(raw: unknown): Taxonomy['scoring'] | null {
  if (!isRecord(raw) || !Array.isArray(raw.rubric)) return null;
  const rubric = raw.rubric.filter(isRecord)
    .filter(step => typeof step.score === 'number' && Number.isInteger(step.score))
    .map(step => ({ score: step.score as number, label: text(step.label, String(step.score)) }));
  return rubric.length >= 2 ? { rubric } : null;
}

export function normalizeIndex(raw: unknown): RadarIndex {
  if (!isRecord(raw) || typeof raw.index_schema !== 'number' || !Array.isArray(raw.products)) {
    throw new LoadError('index.json was read but does not look like an index (index_schema or products missing).');
  }
  if (raw.index_schema !== 1) {
    throw new LoadError(`index.json uses index_schema ${raw.index_schema}; this version of the app reads schema 1.`);
  }
  type P = RadarIndex['products'][number];
  type N = RadarIndex['notes'][number];
  type C = RadarIndex['comparisons'][number];
  type U = P['updates'][number];
  type K = RadarIndex['captures'][number];
  return {
    index_schema: 1,
    built_from: text(raw.built_from),
    built_at: text(raw.built_at),
    build_status: text(raw.build_status, 'ok'),
    errors: list<Record<string, unknown>>(raw.errors).filter(isRecord).map(e => ({ path: text(e.path), message: text(e.message) })),
    taxonomy: normalizeTaxonomy(raw.taxonomy),
    form: isRecord(raw.form) && Array.isArray(raw.form.sections) ? raw.form as unknown as RadarIndex['form'] : null,
    vendors: list<RadarIndex['vendors'][number]>(raw.vendors).filter(v => isRecord(v) && typeof v.id === 'string'),
    products: list<P>(raw.products).filter(p => isRecord(p) && typeof p.id === 'string').map(p => ({
      ...p,
      name: text(p.name, p.id),
      vendor: text(p.vendor),
      status: text(p.status),
      primary_subtype: text(p.primary_subtype),
      kind: text(p.kind),
      origin: text(p.origin),
      license_model: text(p.license_model),
      created: text(p.created),
      created_by: text(p.created_by),
      aliases: list<string>(p.aliases),
      previous_names: list<string>(p.previous_names),
      secondary_subtypes: list<string>(p.secondary_subtypes),
      status_history: list<P['status_history'][number]>(p.status_history).filter(isRecord) as P['status_history'],
      host_platforms: list<string>(p.host_platforms),
      host_versions: list<string>(p.host_versions),
      offices: list<string>(p.offices),
      relations: list<P['relations'][number]>(p.relations).filter(isRecord) as P['relations'],
      relations_in: list<P['relations'][number]>(p.relations_in).filter(isRecord) as P['relations'],
      tags: list<string>(p.tags),
      note_ids: list<string>(p.note_ids),
      comparison_ids: list<string>(p.comparison_ids),
      evaluated_via: list<string>(p.evaluated_via),
      type: typeof p.type === 'string' ? p.type : null,
      vendor_name: typeof p.vendor_name === 'string' ? p.vendor_name : null,
      dossier: isRecord(p.dossier) ? p.dossier : null,
      eval: p.eval === 'queued' || p.eval === 'done' ? p.eval : 'none',
      // Absent in an index built before timelines existed.
      updates: list<U>(p.updates).filter(u => isRecord(u) && typeof u.id === 'string').map(u => ({
        ...u,
        date: text(u.date),
        recorded: text(u.recorded),
        type: text(u.type, 'other'),
        statement: text(u.statement),
        quote: text(u.quote),
        capture: text(u.capture),
        state: text(u.state),
      })),
      capture_ids: list<unknown>(p.capture_ids).filter(id => typeof id === 'string') as string[],
      // Absent in an index built before the run log existed.
      run_history: list<unknown>(p.run_history).filter(isRunLogEntry),
    })),
    notes: list<N>(raw.notes).filter(n => isRecord(n) && typeof n.id === 'string').map(n => ({
      ...n,
      title: text(n.title, n.id),
      date: text(n.date),
      kind: text(n.kind),
      path: text(n.path),
      excerpt: text(n.excerpt),
      products: list<N['products'][number]>(n.products).filter(isRecord) as N['products'],
      attendees: list<string>(n.attendees),
    })),
    comparisons: list<C>(raw.comparisons).filter(c => isRecord(c) && typeof c.id === 'string').map(c => ({
      ...c,
      title: text(c.title, c.id),
      products: list<string>(c.products),
      rows: list<C['rows'][number]>(c.rows).filter(r => isRecord(r) && isRecord(r.cells)),
    })),
    eval_requests: list<RadarIndex['eval_requests'][number]>(raw.eval_requests).filter(r => isRecord(r) && typeof r.id === 'string'),
    // Absent in an index built before captures existed.
    captures: list<K>(raw.captures).filter(c => isRecord(c) && typeof c.id === 'string').map(c => ({
      ...c,
      date: text(c.date),
      received: text(c.received),
      channel: text(c.channel),
      origin: text(c.origin, 'other'),
      subject: text(c.subject, c.id),
      products: list<unknown>(c.products).filter(id => typeof id === 'string') as string[],
      triage: text(c.triage),
      path: text(c.path, paths.capture(c.id)),
      excerpt: text(c.excerpt),
    })),
    // Absent in an index built before questions were typed.
    open_questions: list<unknown>(raw.open_questions).filter(isOpenQuestion).map(q => ({
      ...q,
      candidates: list<Record<string, unknown>>(q.candidates).filter(isRecord).map(c => ({
        ...(typeof c.id === 'string' && SLUG_PATTERN.test(c.id) ? { id: c.id } : {}),
        ...(typeof c.name === 'string' && c.name !== '' ? { name: c.name } : {}),
        ...(typeof c.url === 'string' && safeHttpUrl(c.url) ? { url: c.url } : {}),
      })).filter(c => Object.keys(c).length > 0),
    })),
  };
}

export function normalizeDossier(raw: unknown, id: string): Dossier {
  if (!isRecord(raw)) throw new LoadError(`The dossier for ${id} is not a JSON object.`);
  return {
    ...(raw as Partial<Dossier>),
    id: text(raw.id, id),
    fields: isRecord(raw.fields) ? raw.fields as Dossier['fields'] : {},
    assessments: isRecord(raw.assessments) ? raw.assessments as Dossier['assessments'] : {},
    claims: list<Dossier['claims'][number]>(raw.claims).filter(isRecord) as Dossier['claims'],
    sources: list<Dossier['sources'][number]>(raw.sources).filter(isRecord) as Dossier['sources'],
    flags: list<Dossier['flags'][number]>(raw.flags).filter(isRecord) as Dossier['flags'],
    questions: list<Dossier['questions'][number]>(raw.questions).filter(isRecord) as Dossier['questions'],
    proposed: isRecord(raw.proposed) ? raw.proposed as Dossier['proposed'] : {},
  };
}

function parseJson(source: string, what: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    throw new LoadError(`${what} is not valid JSON.`);
  }
}

/** Read the index. Used by the Connect screen as the connection test. */
export async function loadIndex(client: RepoClient): Promise<RadarIndex> {
  let source: string;
  try {
    source = await client.readRaw(paths.index, config.indexBranch);
  } catch (err) {
    if (err instanceof RepoError && err.status === 404) {
      const exists = await client.repoExists();
      throw new LoadError(exists
        ? `The repository was reached, but it has no index yet: the branch "${config.indexBranch}" or its index.json is missing. Push a first commit to "${config.mainBranch}", wait for the index workflow to finish, then try again.`
        : 'Repository not found (404). Check the owner and repository names, and that the token was granted access to exactly that repository.');
    }
    if (err instanceof RepoError && err.status === 409) {
      throw new LoadError('The repository is empty. Push a first commit, let the index workflow run, then try again.');
    }
    throw err;
  }
  return normalizeIndex(parseJson(source, 'index.json'));
}

/** A dossier from the index branch, or from data/dossiers at another ref (an evaluation branch). */
export async function loadDossier(client: RepoClient, id: string, at?: { ref: string }): Promise<Dossier | null> {
  try {
    const source = at ? await client.readRaw(paths.dossier(id), at.ref) : await client.readRaw(paths.indexDossier(id), config.indexBranch);
    return normalizeDossier(parseJson(source, `The dossier for ${id}`), id);
  } catch (err) {
    if (err instanceof RepoError && err.status === 404) return null;
    throw err;
  }
}
