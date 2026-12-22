// Product list filtering, sorting and grouping. Pure functions; the filter
// state round-trips through the query string of the hash route.

import { nameKey } from './slug.ts';
import type { IndexProduct, Taxonomy } from './types.ts';

export type SortKey = 'name' | 'status' | 'updated';

export interface ProductFilters {
  q: string;
  type: string;
  subtype: string;
  statuses: string[];
  vendor: string;
  platform: string;
  studio: string;
  needsReview: boolean;
  hasDossier: boolean;
  sort: SortKey;
  grouped: boolean;
}

export const DEFAULT_FILTERS: ProductFilters = {
  q: '', type: '', subtype: '', statuses: [], vendor: '', platform: '', studio: '',
  needsReview: false, hasDossier: false, sort: 'name', grouped: false,
};

const SORTS: SortKey[] = ['name', 'status', 'updated'];

export function parseFilters(params: URLSearchParams): ProductFilters {
  const sort = params.get('sort') as SortKey | null;
  return {
    q: params.get('q') ?? '',
    type: params.get('type') ?? '',
    subtype: params.get('subtype') ?? '',
    statuses: (params.get('status') ?? '').split(',').filter(Boolean),
    vendor: params.get('vendor') ?? '',
    platform: params.get('platform') ?? '',
    studio: params.get('studio') ?? '',
    needsReview: params.get('review') === '1',
    hasDossier: params.get('dossier') === '1',
    sort: sort && SORTS.includes(sort) ? sort : 'name',
    grouped: params.get('group') === '1',
  };
}

export function serializeFilters(filters: ProductFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q.trim() !== '') params.set('q', filters.q);
  if (filters.type) params.set('type', filters.type);
  if (filters.subtype) params.set('subtype', filters.subtype);
  if (filters.statuses.length > 0) params.set('status', filters.statuses.join(','));
  if (filters.vendor) params.set('vendor', filters.vendor);
  if (filters.platform) params.set('platform', filters.platform);
  if (filters.studio) params.set('studio', filters.studio);
  if (filters.needsReview) params.set('review', '1');
  if (filters.hasDossier) params.set('dossier', '1');
  if (filters.sort !== 'name') params.set('sort', filters.sort);
  if (filters.grouped) params.set('group', '1');
  return params;
}

export function activeFilterCount(filters: ProductFilters): number {
  return [
    filters.type, filters.subtype, filters.vendor, filters.platform, filters.studio,
    filters.statuses.length > 0, filters.needsReview, filters.hasDossier,
  ].filter(Boolean).length;
}

/** Every search word must occur in the name, an alias, a previous name, the vendor or a tag. */
export function matchesSearch(product: IndexProduct, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    product.name, ...product.aliases, ...product.previous_names,
    product.vendor_name ?? '', product.vendor, ...product.tags,
  ].join('\n').toLowerCase();
  const squashed = nameKey(haystack);
  return words.every(word => haystack.includes(word) || (nameKey(word) !== '' && squashed.includes(nameKey(word))));
}

export function needsReview(product: IndexProduct): boolean {
  return (product.needs_review?.length ?? 0) > 0;
}

export function filterProducts(products: IndexProduct[], filters: ProductFilters): IndexProduct[] {
  return products.filter(product => {
    if (!matchesSearch(product, filters.q)) return false;
    if (filters.type && product.type !== filters.type) return false;
    if (filters.subtype && product.primary_subtype !== filters.subtype && !product.secondary_subtypes.includes(filters.subtype)) return false;
    if (filters.statuses.length > 0 && !filters.statuses.includes(product.status)) return false;
    if (filters.vendor && product.vendor !== filters.vendor) return false;
    if (filters.platform && !product.host_platforms.includes(filters.platform)) return false;
    if (filters.studio && !(product.studios ?? []).includes(filters.studio)) return false;
    if (filters.needsReview && !needsReview(product)) return false;
    if (filters.hasDossier && product.dossier === null) return false;
    return true;
  });
}

/** Date of the latest recorded change: last status change, dossier generation or creation. */
export function lastUpdated(product: IndexProduct): string {
  const candidates = [
    product.created,
    product.status_history[product.status_history.length - 1]?.date ?? '',
    product.dossier?.generated_at ?? '',
    product.cost?.as_of ?? '',
  ];
  return candidates.map(c => c.slice(0, 10)).sort().pop() ?? '';
}

const byName = (a: IndexProduct, b: IndexProduct) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

export function sortProducts(products: IndexProduct[], sort: SortKey, taxonomy: Taxonomy | null): IndexProduct[] {
  const list = [...products];
  if (sort === 'status') {
    const order = new Map((taxonomy?.statuses ?? []).map((status, i) => [status.id, i]));
    const rank = (p: IndexProduct) => order.get(p.status) ?? Number.MAX_SAFE_INTEGER;
    return list.sort((a, b) => rank(a) - rank(b) || byName(a, b));
  }
  if (sort === 'updated') return list.sort((a, b) => lastUpdated(b).localeCompare(lastUpdated(a)) || byName(a, b));
  return list.sort(byName);
}

export interface ProductGroup { id: string; label: string; products: IndexProduct[] }

/** Groups in taxonomy order; products whose type is unknown come last. */
export function groupByType(products: IndexProduct[], taxonomy: Taxonomy | null): ProductGroup[] {
  const groups: ProductGroup[] = (taxonomy?.types ?? []).map(type => ({ id: type.id, label: type.label, products: [] }));
  const other: ProductGroup = { id: '', label: 'No type', products: [] };
  for (const product of products) {
    (groups.find(group => group.id === product.type) ?? other).products.push(product);
  }
  return [...groups, other].filter(group => group.products.length > 0);
}

export interface SubtypeInfo { id: string; label: string; typeId: string; typeLabel: string; comparable: boolean }

export function subtypeIndex(taxonomy: Taxonomy | null): Map<string, SubtypeInfo> {
  const map = new Map<string, SubtypeInfo>();
  for (const type of taxonomy?.types ?? []) {
    for (const subtype of type.subtypes) {
      map.set(subtype.id, { id: subtype.id, label: subtype.label, typeId: type.id, typeLabel: type.label, comparable: subtype.comparable === true });
    }
  }
  return map;
}

/** Existing products whose name, alias, id or website host matches a candidate name or URL. */
export function findNearDuplicates(products: IndexProduct[], name: string, url = ''): IndexProduct[] {
  const key = nameKey(name);
  const host = hostOf(url);
  if (key.length < 2 && host === '') return [];
  return products.filter(product => {
    const keys = [product.name, product.id, ...product.aliases, ...product.previous_names].map(nameKey).filter(Boolean);
    if (key.length >= 2) {
      if (keys.includes(key)) return true;
      if (key.length >= 4 && keys.some(k => k.length >= 4 && (k.includes(key) || key.includes(k)))) return true;
      if (keys.some(k => Math.abs(k.length - key.length) <= 1 && key.length >= 5 && editDistance(k, key) <= 1)) return true;
    }
    return host !== '' && hostOf(product.website ?? '') === host && pathOf(product.website ?? '') === pathOf(url);
  });
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}
function pathOf(url: string): string {
  try { return new URL(url).pathname.replace(/\/+$/, '').toLowerCase(); } catch { return ''; }
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
