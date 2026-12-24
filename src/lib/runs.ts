// Run history (data/run-log, joined with the dossier's run_history by the index build): labels,
// tones, cost text and the grouping the product page shows.
import type { RunAttempt, RunEvent, RunLogEntry } from './types.ts';

export const OUTCOME_LABELS: Record<string, string> = {
  produced: 'Produced this dossier',
  accepted: 'Accepted',
  'awaiting-review': 'Waiting for review',
  'gate-failed': 'Quality gate not passed',
  'handed-over': 'Handed to the advanced model',
  'high-flag-review': 'High-severity flag, waiting for review',
  'needs-human': 'Question for a person',
  'no-evidence': 'No evidence found',
  failed: 'Failed',
  'limit-paused': 'Paused at a usage limit',
  interrupted: 'Interrupted',
  superseded: 'Replaced by a later run',
};

export function outcomeLabel(outcome: string): string {
  return OUTCOME_LABELS[outcome] ?? outcome;
}

export function outcomeTone(outcome: string): 'good' | 'warn' | 'bad' | 'muted' | 'info' {
  switch (outcome) {
    case 'accepted':
    case 'produced':
      return 'good';
    case 'handed-over':
    case 'awaiting-review':
    case 'limit-paused':
      return 'info';
    case 'gate-failed':
    case 'high-flag-review':
    case 'needs-human':
    case 'no-evidence':
      return 'warn';
    case 'failed':
    case 'interrupted':
      return 'bad';
    default:
      return 'muted';
  }
}

export function eventLabel(event: RunEvent): string {
  const who = event.by === 'person' ? 'by a person' : 'by the queue';
  if (event.event === 'accepted') return `Accepted ${who}${event.dossier_version ? ` (dossier v${event.dossier_version})` : ''}`;
  if (event.event === 'handed-over') return `Handed to the ${event.to === 'advanced' ? 'advanced model' : `${event.to ?? 'next'} lane`} ${who}`;
  if (event.event === 'retry-requested') return `Retry requested ${who}`;
  return event.event;
}

export function laneLabel(a: Pick<RunAttempt, 'lane' | 'engine' | 'model'>): string {
  const lane = a.lane === 'advanced' ? 'Advanced lane' : a.lane === 'main' ? 'Main lane' : 'Run by hand';
  const engine = a.engine === 'claude-code' ? 'Claude Code (subscription)' : a.engine === 'api' ? 'Anthropic API' : 'local model';
  return `${lane} · ${engine} · ${a.model}`;
}

export function costText(cost: RunAttempt['cost']): string {
  if (cost.billing === 'subscription') {
    return typeof cost.notional_usd === 'number'
      ? `subscription, not billed (list-price equivalent $${cost.notional_usd.toFixed(2)})`
      : 'subscription, not billed';
  }
  if (cost.billing === 'api') return typeof cost.usd === 'number' ? `$${cost.usd.toFixed(2)} billed` : 'billed, amount not recorded';
  return 'local model, no charge';
}

export function usageText(a: RunAttempt): string {
  const parts = [
    `${a.usage.searches} of ${a.usage.search_limit} searches`,
    `${a.usage.fetches} of ${a.usage.fetch_limit} fetches`,
    `${a.usage.registry_lookups} registry lookup${a.usage.registry_lookups === 1 ? '' : 's'}`,
    `${a.model_calls.total} model call${a.model_calls.total === 1 ? '' : 's'}${a.model_calls.failed > 0 ? ` (${a.model_calls.failed} failed)` : ''}`,
  ];
  if (a.tokens) parts.push(`${a.tokens.input.toLocaleString('en-US')} tokens in, ${a.tokens.output.toLocaleString('en-US')} out`);
  if (a.usage.budget_exhausted) parts.push('budget used up');
  return parts.join(' · ');
}

export interface RequestGroup {
  /** Request id, or null for runs without a request. */
  request: string | null;
  entries: RunLogEntry[];
}

/** Entries grouped by request, in the order the requests first appear (oldest first). */
export function groupByRequest(history: RunLogEntry[]): RequestGroup[] {
  const groups: RequestGroup[] = [];
  const byKey = new Map<string, RequestGroup>();
  for (const entry of history) {
    const key = entry.request_id ?? '';
    let group = byKey.get(key);
    if (!group) {
      group = { request: entry.request_id, entries: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

/** For each attempt id: the earlier attempt that handed it over (same request, lane changed after a hand-over). */
export function handoverLinks(history: RunLogEntry[]): Map<string, RunAttempt> {
  const links = new Map<string, RunAttempt>();
  const lastHanded = new Map<string, RunAttempt>();
  for (const entry of history) {
    if (entry.kind !== 'attempt') continue;
    const key = entry.request_id ?? '';
    const from = lastHanded.get(key);
    if (from && entry.lane === 'advanced') {
      links.set(entry.id, from);
      lastHanded.delete(key);
    }
    if (entry.outcome === 'handed-over') lastHanded.set(key, entry);
  }
  // A hand-over by a person (queue --advance) links the attempt before it to the next advanced attempt.
  let previous: RunAttempt | null = null;
  const pending = new Map<string, RunAttempt>();
  for (const entry of history) {
    if (entry.kind === 'attempt') {
      const key = entry.request_id ?? '';
      const from = pending.get(key);
      if (from && entry.lane === 'advanced' && !links.has(entry.id)) {
        links.set(entry.id, from);
        pending.delete(key);
      }
      previous = entry;
    } else if (entry.event === 'handed-over' && previous && previous.request_id === entry.request_id) {
      pending.set(entry.request_id ?? '', previous);
    }
  }
  return links;
}

export interface RunTotals {
  attempts: number;
  accepted: number;
  handedOver: number;
  failed: number;
  minutes: number;
  billedUsd: number;
  notionalUsd: number;
}

export function runTotals(history: RunLogEntry[]): RunTotals {
  const attempts = history.filter((e): e is RunAttempt => e.kind === 'attempt');
  const events = history.filter((e): e is RunEvent => e.kind === 'event');
  return {
    attempts: attempts.length,
    accepted: attempts.filter(a => a.outcome === 'accepted').length + events.filter(e => e.event === 'accepted').length,
    handedOver: attempts.filter(a => a.outcome === 'handed-over').length + events.filter(e => e.event === 'handed-over').length,
    failed: attempts.filter(a => ['gate-failed', 'failed', 'interrupted', 'no-evidence'].includes(a.outcome)).length,
    minutes: attempts.reduce((n, a) => n + a.minutes, 0),
    billedUsd: attempts.reduce((n, a) => n + (a.cost.billing === 'api' ? a.cost.usd ?? 0 : 0), 0),
    notionalUsd: attempts.reduce((n, a) => n + (a.cost.billing === 'subscription' ? a.cost.notional_usd ?? 0 : 0), 0),
  };
}
