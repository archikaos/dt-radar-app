import type { Cost, StatusDef, Taxonomy } from './types.ts';

/** "vendor-claim-unverified" -> "Vendor claim unverified"; "in_use" -> "In use". */
export function humanize(value: string): string {
  const text = value.replace(/[-_]+/g, ' ').trim();
  return text === '' ? '' : text.charAt(0).toUpperCase() + text.slice(1);
}

const STATE_LABELS: Record<string, string> = {
  verified: 'Verified',
  'vendor-claim-unverified': 'Vendor claim, unverified',
  'not-found': 'Not found',
  'not-published': 'Not published',
  'not-applicable': 'Not applicable',
  conflicting: 'Conflicting',
  'user-observed': 'Observed in trial',
  'not-researched': 'Not researched',
  superseded: 'Superseded',
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state] ?? humanize(state);
}

/** Visual tone of an evidence state; unknown states are neutral. */
export function stateTone(state: string): 'good' | 'warn' | 'bad' | 'muted' | 'info' {
  switch (state) {
    case 'verified': return 'good';
    case 'user-observed': return 'info';
    case 'vendor-claim-unverified': return 'warn';
    case 'conflicting': return 'bad';
    default: return 'muted';
  }
}

export function statusDef(taxonomy: Taxonomy | null, id: string): StatusDef {
  return taxonomy?.statuses.find(s => s.id === id) ?? { id, label: humanize(id), group: 'pipeline' };
}

export const STATUS_GROUPS: { id: string; label: string }[] = [
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'in_use', label: 'In use' },
  { id: 'closed', label: 'Closed' },
];

export function formatCost(cost: Cost | undefined): string {
  if (!cost) return '';
  const amount = Number.isFinite(cost.amount) ? cost.amount.toLocaleString('en-US') : String(cost.amount);
  return `${cost.currency} ${amount} ${humanize(cost.unit).toLowerCase()}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Text form of any dossier value, for table cells and comparisons. */
export function valueToText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(valueToText).filter(part => part !== '').join('; ');
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, inner]) => [key, valueToText(inner)] as const)
      .filter(([, text]) => text !== '')
      .map(([key, text]) => `${humanize(key)}: ${text}`)
      .join(', ');
  }
  return String(value);
}

export function splitList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const item = part.trim();
    if (item !== '' && !seen.has(item)) { seen.add(item); out.push(item); }
  }
  return out;
}

export function splitLines(text: string): string[] {
  return text.split('\n').map(line => line.replace(/^\s*[-*]\s+/, '').trim()).filter(line => line !== '');
}
