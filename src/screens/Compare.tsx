import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty, ErrorNote, ExternalLink, PageHeader, Skeleton, StateBadge } from '../components/ui.tsx';
import { comparableSubtypes, deriveCompareRows, onlyDifferences } from '../lib/compare.ts';
import type { CompareCell, CompareRow } from '../lib/compare.ts';
import type { Dossier } from '../lib/types.ts';
import { useApp, useAsync } from '../state/store.tsx';

function Cell({ cell }: { cell: CompareCell | undefined }) {
  if (!cell) return <td />;
  return (
    <td>
      <div className="cell-text">{cell.text !== '' ? cell.text : <span className="muted">No value</span>}</div>
      {cell.state && <StateBadge state={cell.state} />}
      {cell.note && <div className="muted cell-note">{cell.note}</div>}
      {cell.sources.length > 0 && (
        <details className="cell-sources">
          <summary>{cell.sources.length === 1 ? 'Source' : `${cell.sources.length} sources`}</summary>
          <ul>
            {cell.sources.map((source, i) => (
              <li key={i}>
                {source.url ? <ExternalLink href={source.url}>{source.label}</ExternalLink> : <span>{source.label}</span>}
                {source.quote && <blockquote>{source.quote}</blockquote>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </td>
  );
}

export function Compare() {
  const { index, getDossier } = useApp();
  const [params, setParams] = useSearchParams();
  const subtypeId = params.get('subtype') ?? '';
  const setId = params.get('set') ?? '';
  const diffOnly = params.get('diff') === '1';
  const picked = params.get('p');

  const taxonomy = index?.taxonomy ?? null;
  const products = index?.products ?? [];
  const subtypes = useMemo(() => comparableSubtypes(products, taxonomy), [products, taxonomy]);
  const sets = (index?.comparisons ?? []).filter(c => c.status !== 'archived' || c.id === setId);
  const comparison = setId ? index?.comparisons.find(c => c.id === setId) ?? null : null;

  const candidates = useMemo(() => {
    if (comparison) return comparison.products.map(id => products.find(p => p.id === id)).filter(p => p !== undefined);
    if (subtypeId) return products.filter(p => p.primary_subtype === subtypeId || p.secondary_subtypes.includes(subtypeId)).sort((a, b) => a.name.localeCompare(b.name));
    return [];
  }, [comparison, subtypeId, products]);

  const selectedIds = useMemo(() => {
    const candidateIds = candidates.map(p => p.id);
    if (picked === null) return candidateIds;
    const wanted = picked.split(',').filter(Boolean);
    return candidateIds.filter(id => wanted.includes(id));
  }, [picked, candidates]);
  const selected = candidates.filter(p => selectedIds.includes(p.id));
  const selectedKey = selectedIds.join(',');

  const dossiers = useAsync(async () => {
    const entries = await Promise.all(selected.map(async p => [p.id, p.dossier ? await getDossier(p.id) : null] as const));
    return Object.fromEntries(entries) as Record<string, Dossier | null>;
  }, [selectedKey, index?.built_from, getDossier]);

  const rows = useMemo<CompareRow[]>(() => {
    if (selected.length === 0) return [];
    const all = deriveCompareRows({ products: selected, dossiers: dossiers.data ?? {}, form: index?.form ?? null, taxonomy, comparison });
    return diffOnly ? onlyDifferences(all) : all;
    // selectedKey stands in for `selected`, which is rebuilt on every render.
  }, [selectedKey, dossiers.data, index, taxonomy, comparison, diffOnly]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  const toggle = (id: string) => {
    const next = selectedIds.includes(id) ? selectedIds.filter(x => x !== id) : [...selectedIds, id];
    set({ p: next.length === candidates.length ? null : next.join(',') || 'none' });
  };

  const comparable = subtypes.filter(s => s.comparable);
  const others = subtypes.filter(s => !s.comparable);
  let lastGroup = '';

  return (
    <>
      <PageHeader title="Compare" />
      <div className="compare-controls">
        <label>Subtype
          <select value={subtypeId} onChange={e => set({ subtype: e.target.value, set: null, p: null })}>
            <option value="">Choose a subtype</option>
            <optgroup label="Comparable subtypes">
              {comparable.map(s => <option key={s.id} value={s.id}>{s.typeLabel} / {s.label} ({s.count})</option>)}
            </optgroup>
            {others.length > 0 && (
              <optgroup label="Other subtypes">
                {others.map(s => <option key={s.id} value={s.id}>{s.typeLabel} / {s.label} ({s.count})</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <label>Saved comparison set
          <select value={setId} onChange={e => set({ set: e.target.value, subtype: null, p: null })}>
            <option value="">{sets.length === 0 ? 'No saved sets' : 'Choose a set'}</option>
            {sets.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={diffOnly} onChange={e => set({ diff: e.target.checked ? '1' : null })} /> Only differences</label>
      </div>

      {setId && !comparison && <ErrorNote message={`No comparison set with the id "${setId}" is in the index.`} />}
      {comparison?.notes && <p className="muted">{comparison.notes}</p>}

      {candidates.length > 0 && (
        <fieldset className="compare-pick">
          <legend>Products ({selected.length} of {candidates.length} shown)</legend>
          {candidates.map(p => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={selectedIds.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name}
            </label>
          ))}
        </fieldset>
      )}

      {!subtypeId && !setId && <Empty>Choose a subtype or a saved comparison set to put its products side by side.</Empty>}
      {(subtypeId || comparison) && candidates.length === 0 && <Empty>No product has this subtype.</Empty>}
      {candidates.length > 0 && selected.length === 0 && <Empty>Tick at least one product.</Empty>}
      {dossiers.status === 'error' && <ErrorNote message={dossiers.error ?? ''} onRetry={dossiers.reload} />}
      {dossiers.status === 'loading' && selected.some(p => p.dossier) && <Skeleton lines={2} />}

      {selected.length > 0 && (
        <div className="compare-scroll" tabIndex={0} role="region" aria-label="Comparison table">
          <table className="compare-table">
            <thead>
              <tr>
                <th scope="col" className="row-head">Field</th>
                {selected.map(p => <th key={p.id} scope="col"><Link to={`/products/${encodeURIComponent(p.id)}`}>{p.name}</Link></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={selected.length + 1} className="muted">{diffOnly ? 'No row differs between these products.' : 'Nothing to compare.'}</td></tr>}
              {rows.map(row => {
                const heading = row.group !== lastGroup;
                lastGroup = row.group;
                return [
                  heading && <tr key={`g:${row.key}`} className="group-row"><th scope="colgroup" colSpan={selected.length + 1}>{row.group}</th></tr>,
                  <tr key={row.key} className={row.differs ? 'differs' : ''}>
                    <th scope="row" className="row-head">{row.label}{row.differs && <span className="visually-hidden"> (differs)</span>}</th>
                    {selected.map(p => <Cell key={p.id} cell={row.cells[p.id]} />)}
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
