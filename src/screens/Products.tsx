import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Chip, Empty, PageHeader, StatusBadge } from '../components/ui.tsx';
import {
  activeFilterCount, DEFAULT_FILTERS, filterProducts, groupByType, lastUpdated, needsReview, parseFilters, serializeFilters, sortProducts, subtypeIndex,
} from '../lib/filters.ts';
import type { ProductFilters, SubtypeInfo } from '../lib/filters.ts';
import { humanize } from '../lib/format.ts';
import type { IndexProduct, Taxonomy } from '../lib/types.ts';
import { useApp } from '../state/store.tsx';

export function ProductCard({ product, taxonomy, subtypes }: { product: IndexProduct; taxonomy: Taxonomy | null; subtypes: Map<string, SubtypeInfo> }) {
  const subtype = subtypes.get(product.primary_subtype);
  return (
    <li className="product-card">
      <div className="product-card-main">
        <Link to={`/products/${encodeURIComponent(product.id)}`} className="product-name">{product.name}</Link>
        <span className="muted">{product.vendor_name ?? product.vendor}</span>
      </div>
      <div className="product-card-meta">
        <StatusBadge status={product.status} taxonomy={taxonomy} />
        <span className="muted">{subtype ? `${subtype.typeLabel} / ${subtype.label}` : product.primary_subtype}</span>
        {product.dossier && <Chip tone="good">Dossier</Chip>}
        {product.eval === 'queued' && <Chip tone="info">Evaluation queued</Chip>}
        {needsReview(product) && <Chip tone="warn">Needs review</Chip>}
        <span className="muted updated">Updated {lastUpdated(product)}</span>
      </div>
    </li>
  );
}

export function Products() {
  const { index } = useApp();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const taxonomy = index?.taxonomy ?? null;
  const subtypes = useMemo(() => subtypeIndex(taxonomy), [taxonomy]);
  const all = index?.products ?? [];

  const visible = useMemo(() => sortProducts(filterProducts(all, filters), filters.sort, taxonomy), [all, filters, taxonomy]);
  const groups = useMemo(() => (filters.grouped ? groupByType(visible, taxonomy) : []), [filters.grouped, visible, taxonomy]);

  const update = (patch: Partial<ProductFilters>) => setParams(serializeFilters({ ...filters, ...patch }), { replace: true });
  const toggleStatus = (id: string) => update({ statuses: filters.statuses.includes(id) ? filters.statuses.filter(s => s !== id) : [...filters.statuses, id] });

  const typeOptions = taxonomy?.types ?? [];
  const subtypeOptions = (filters.type ? typeOptions.filter(t => t.id === filters.type) : typeOptions).flatMap(t => t.subtypes);
  const vendors = useMemo(() => [...(index?.vendors ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [index]);
  const studios = taxonomy?.enums.studio ?? [];
  const platforms = taxonomy?.enums.host_platform ?? [...new Set(all.flatMap(p => p.host_platforms))].sort();
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of all) counts.set(product.status, (counts.get(product.status) ?? 0) + 1);
    return counts;
  }, [all]);
  const active = activeFilterCount(filters);
  const [panelOpen, setPanelOpen] = useState(active > 0);

  return (
    <>
      <PageHeader title="Products" actions={<Link to="/new" className="button">New product</Link>} />

      <div className="filters" role="search">
        <label className="search-label" htmlFor="product-search">Search products</label>
        <input id="product-search" type="search" className="search" value={filters.q} placeholder="Name, alias or vendor"
          onChange={e => update({ q: e.target.value })} />

        <details className="filter-panel" open={panelOpen} onToggle={event => setPanelOpen((event.currentTarget as HTMLDetailsElement).open)}>
          <summary>Filters{active > 0 ? ` (${active})` : ''}</summary>
          <div className="filter-grid">
            <label>Type
              <select value={filters.type} onChange={e => update({ type: e.target.value, subtype: '' })}>
                <option value="">All types</option>
                {typeOptions.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            <label>Subtype
              <select value={filters.subtype} onChange={e => update({ subtype: e.target.value })}>
                <option value="">All subtypes</option>
                {subtypeOptions.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
            <label>Vendor
              <select value={filters.vendor} onChange={e => update({ vendor: e.target.value })}>
                <option value="">All vendors</option>
                {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label>Host platform
              <select value={filters.platform} onChange={e => update({ platform: e.target.value })}>
                <option value="">All platforms</option>
                {platforms.map(p => <option key={p} value={p}>{humanize(p)}</option>)}
              </select>
            </label>
            {studios.length > 0 && (
              <label>Studio
                <select value={filters.studio} onChange={e => update({ studio: e.target.value })}>
                  <option value="">All studios</option>
                  {studios.map(id => <option key={id} value={id}>{humanize(id)}</option>)}
                </select>
              </label>
            )}
          </div>
          <fieldset className="status-filter">
            <legend>Status</legend>
            {(taxonomy?.statuses ?? []).map(status => (
              <label key={status.id} className="check">
                <input type="checkbox" checked={filters.statuses.includes(status.id)} onChange={() => toggleStatus(status.id)} />
                {status.label} <span className="muted">{statusCounts.get(status.id) ?? 0}</span>
              </label>
            ))}
          </fieldset>
          <div className="toggle-row">
            <label className="check"><input type="checkbox" checked={filters.needsReview} onChange={e => update({ needsReview: e.target.checked })} /> Needs review</label>
            <label className="check"><input type="checkbox" checked={filters.hasDossier} onChange={e => update({ hasDossier: e.target.checked })} /> Has dossier</label>
            {active > 0 && <button type="button" className="button small" onClick={() => setParams(serializeFilters({ ...DEFAULT_FILTERS, q: filters.q, sort: filters.sort, grouped: filters.grouped }), { replace: true })}>Clear filters</button>}
          </div>
        </details>

        <div className="list-controls">
          <p className="result-count" aria-live="polite">{visible.length} of {all.length} products</p>
          <label>Sort
            <select value={filters.sort} onChange={e => update({ sort: e.target.value as ProductFilters['sort'] })}>
              <option value="name">Name</option>
              <option value="status">Status</option>
              <option value="updated">Last updated</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={filters.grouped} onChange={e => update({ grouped: e.target.checked })} /> Group by type</label>
        </div>
      </div>

      {visible.length === 0 && <Empty>No product matches. Change the search or the filters.</Empty>}

      {!filters.grouped && visible.length > 0 && (
        <ul className="product-list">
          {visible.map(product => <ProductCard key={product.id} product={product} taxonomy={taxonomy} subtypes={subtypes} />)}
        </ul>
      )}

      {filters.grouped && groups.map(group => (
        <section key={group.id || 'none'} aria-label={group.label}>
          <h2 className="group-heading">{group.label} <span className="muted">{group.products.length}</span></h2>
          <ul className="product-list">
            {group.products.map(product => <ProductCard key={product.id} product={product} taxonomy={taxonomy} subtypes={subtypes} />)}
          </ul>
        </section>
      ))}
    </>
  );
}
