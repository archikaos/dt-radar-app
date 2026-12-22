import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty, ErrorNote, ExternalLink, PageHeader, Skeleton, StateBadge } from '../components/ui.tsx';
import { comparableSubtypes, deriveCompareRows, gapDrivers, onlyDifferences, scoreTotals } from '../lib/compare.ts';
import type { CellSource, CompareCell, CompareRow, ProductTotal } from '../lib/compare.ts';
import { humanize } from '../lib/format.ts';
import { isScored, rubricLabel, rubricOf } from '../lib/scorecard.ts';
import type { Comparison, Dossier, IndexProduct, RubricStep } from '../lib/types.ts';
import { useApp, useAsync } from '../state/store.tsx';

function Sources({ sources }: { sources: CellSource[] }) {
  return (
    <ul>
      {sources.map((source, i) => (
        <li key={i}>
          {source.url ? <ExternalLink href={source.url}>{source.label}</ExternalLink> : <span>{source.label}</span>}
          {source.quote && <blockquote>{source.quote}</blockquote>}
        </li>
      ))}
    </ul>
  );
}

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
          <Sources sources={cell.sources} />
        </details>
      )}
    </td>
  );
}

/** A scorecard cell: score chip (an unscored cell shows a dash, never 0), evidence state, details on tap. */
function ScoreCell({ cell, rubric, promisedActive }: { cell: CompareCell | undefined; rubric: readonly RubricStep[]; promisedActive: boolean }) {
  if (!cell) return <td><span className="score-chip unscored" aria-label="Not scored">—</span></td>;
  const counted = promisedActive && cell.promised && cell.score !== undefined ? cell.promised.score : cell.score;
  const label = counted === undefined ? 'Not scored' : rubricLabel(rubric, counted) ?? `Score ${counted}`;
  const hasDetails = cell.text !== '' || Boolean(cell.note) || cell.sources.length > 0 || Boolean(cell.promised);
  return (
    <td>
      <div className="score-line">
        {counted === undefined
          ? <span className="score-chip unscored" title="Not scored" aria-label="Not scored">—</span>
          : <span className={`score-chip${promisedActive && cell.promised ? ' promised' : ''}`} title={label} aria-label={`Score ${counted}: ${label}`}>{counted}</span>}
        {cell.promised && !promisedActive && <span className="muted promised-hint">promised {cell.promised.score}</span>}
        {cell.state && <StateBadge state={cell.state} />}
      </div>
      {hasDetails && (
        <details className="cell-sources">
          <summary>Details</summary>
          <p className="cell-note"><strong>{label}</strong></p>
          {cell.text !== '' && <p className="cell-text">{cell.text}</p>}
          {cell.note && <p className="muted cell-note">{cell.note}</p>}
          {cell.promised && (
            <p className="cell-note">
              Promised score {cell.promised.score} ({rubricLabel(rubric, cell.promised.score) ?? 'not on the rubric'}), basis {humanize(cell.promised.basis).toLowerCase()}
              {cell.promised.expected ? `, expected ${cell.promised.expected}` : ''}{cell.promised.ref ? `, recorded in ${cell.promised.ref}` : ''}
              {promisedActive && cell.score !== undefined ? `. Delivered today: ${cell.score}.` : '.'}
            </p>
          )}
          {cell.sources.length > 0 && <Sources sources={cell.sources} />}
        </details>
      )}
    </td>
  );
}

export function totalText(total: ProductTotal | undefined): string {
  if (!total || total.scored === 0) return '— (0 scored)';
  return `${total.total} / ${total.max} (${total.scored} scored)`;
}

interface ScorecardProps {
  comparison: Comparison;
  rows: CompareRow[];
  selected: IndexProduct[];
  scenario: string | null;
  diffOnly: boolean;
}

function Scorecard({ comparison, rows, selected, scenario, diffOnly }: ScorecardProps) {
  const { index } = useApp();
  const rubric = rubricOf(comparison, index?.taxonomy);
  const promisedActive = scenario !== null && comparison.scenarios?.find(s => s.id === scenario)?.rule === 'promised';
  const totals = scoreTotals(comparison, selected.map(p => p.id), { scenario, taxonomy: index?.taxonomy ?? null });
  const span = selected.length + 3;
  let lastGroup = '';
  return (
    <div className="compare-scroll" tabIndex={0} role="region" aria-label="Scorecard">
      <table className="compare-table scorecard">
        <thead>
          <tr>
            <th scope="col" className="row-head">Criterion</th>
            <th scope="col" className="narrow-col">Weight</th>
            <th scope="col" className="req-col">Requirement</th>
            {selected.map(p => <th key={p.id} scope="col"><Link to={`/products/${encodeURIComponent(p.id)}`}>{p.name}</Link></th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={span} className="muted">{diffOnly ? 'No criterion differs between these products.' : 'This set has no criteria yet.'}</td></tr>}
          {rows.map(row => {
            const heading = row.group !== lastGroup;
            lastGroup = row.group;
            const meta = row.scorecard;
            return [
              heading && <tr key={`g:${row.key}`} className="group-row"><th scope="colgroup" colSpan={span}>{row.group}</th></tr>,
              <tr key={row.key} className={row.differs ? 'differs' : ''}>
                <th scope="row" className="row-head">
                  {meta?.id && <span className="row-id">{meta.id}</span>} {row.label}
                  {row.differs && <span className="visually-hidden"> (differs)</span>}
                  {meta?.note && <div className="muted cell-note">{meta.note}</div>}
                </th>
                <td className="narrow-col">{meta?.weight ?? <span className="muted">—</span>}</td>
                <td className="req-col">{meta?.requirement ? humanize(meta.requirement) : <span className="muted">—</span>}</td>
                {selected.map(p => <ScoreCell key={p.id} cell={row.cells[p.id]} rubric={rubric} promisedActive={promisedActive} />)}
              </tr>,
            ];
          })}
        </tbody>
        <tfoot>
          <tr className="totals-row">
            <th scope="row" className="row-head">Total</th>
            <td className="narrow-col" />
            <td className="req-col" />
            {selected.map(p => <td key={p.id}><strong>{totalText(totals[p.id])}</strong></td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function GapDrivers({ comparison, selected, scenario, a, b, onPick }: {
  comparison: Comparison; selected: IndexProduct[]; scenario: string | null; a: string; b: string; onPick(patch: Record<string, string | null>): void;
}) {
  const nameOf = (id: string) => selected.find(p => p.id === id)?.name ?? id;
  const drivers = a !== b ? gapDrivers(comparison, a, b, scenario) : [];
  return (
    <section className="gap-drivers" aria-labelledby="gap-heading">
      <h2 id="gap-heading">What drives the gap</h2>
      <div className="field-row">
        <label>First product
          <select value={a} onChange={e => onPick({ ga: e.target.value })}>
            {selected.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Second product
          <select value={b} onChange={e => onPick({ gb: e.target.value })}>
            {selected.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      {a === b && <p className="muted">Choose two different products.</p>}
      {a !== b && drivers.length === 0 && <p className="muted">No criterion scored for both products separates them.</p>}
      {drivers.length > 0 && (
        <ol className="gap-list">
          {drivers.map(d => (
            <li key={d.index}>
              <strong>{d.id ? `${d.id} ` : ''}{d.feature}</strong>: {nameOf(d.delta > 0 ? a : b)} ahead by {Math.abs(d.delta)}
              <span className="muted"> ({d.scoreA} vs {d.scoreB}, weight {d.weight})</span>
            </li>
          ))}
        </ol>
      )}
    </section>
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
  const scored = comparison ? isScored(comparison) : false;
  const requestedScenario = params.get('scenario');
  const scenario = requestedScenario !== null && comparison?.scenarios?.some(s => s.id === requestedScenario) ? requestedScenario : null;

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
  const scoreRows = scored ? rows.filter(row => row.scorecard) : [];
  const otherRows = scored ? rows.filter(row => !row.scorecard) : rows;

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

  const requestedA = params.get('ga') ?? '';
  const requestedB = params.get('gb') ?? '';
  const gapA = selectedIds.includes(requestedA) ? requestedA : selectedIds[0] ?? '';
  const gapB = selectedIds.includes(requestedB) ? requestedB : selectedIds.find(id => id !== gapA) ?? '';

  const comparable = subtypes.filter(s => s.comparable);
  const others = subtypes.filter(s => !s.comparable);
  let lastGroup = '';
  const reset = { p: null, scenario: null, ga: null, gb: null };

  return (
    <>
      <PageHeader
        title="Compare"
        actions={comparison
          ? <Link className="button" to={`/compare/${encodeURIComponent(comparison.id)}/edit`}>Edit set</Link>
          : subtypeId ? <Link className="button" to={`/compare/new?subtype=${encodeURIComponent(subtypeId)}`}>New set from this subtype</Link> : undefined}
      />
      <div className="compare-controls">
        <label>Subtype
          <select value={subtypeId} onChange={e => set({ subtype: e.target.value, set: null, ...reset })}>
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
          <select value={setId} onChange={e => set({ set: e.target.value, subtype: null, ...reset })}>
            <option value="">{sets.length === 0 ? 'No saved sets' : 'Choose a set'}</option>
            {sets.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={diffOnly} onChange={e => set({ diff: e.target.checked ? '1' : null })} /> Only differences</label>
      </div>

      {setId && !comparison && <ErrorNote message={`No comparison set with the id "${setId}" is in the index.`} />}
      {comparison?.notes && <p className="muted">{comparison.notes}</p>}
      {scored && comparison && (comparison.scored_by || comparison.scored_on) && (
        <p className="muted">Scored{comparison.scored_by ? ` by ${comparison.scored_by}` : ''}{comparison.scored_on ? ` on ${comparison.scored_on}` : ''}.</p>
      )}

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

      {scored && comparison && (comparison.scenarios?.length ?? 0) > 0 && (
        <div className="scenario-toggle" role="group" aria-label="Scenario">
          <button type="button" className="button small" aria-pressed={scenario === null} onClick={() => set({ scenario: null })}>As scored</button>
          {comparison.scenarios?.map(s => (
            <button key={s.id} type="button" className="button small" aria-pressed={scenario === s.id} onClick={() => set({ scenario: s.id })}>{s.title}</button>
          ))}
        </div>
      )}

      {!subtypeId && !setId && <Empty>Choose a subtype or a saved comparison set to put its products side by side.</Empty>}
      {(subtypeId || comparison) && candidates.length === 0 && <Empty>No product has this subtype.</Empty>}
      {candidates.length > 0 && selected.length === 0 && <Empty>Tick at least one product.</Empty>}
      {dossiers.status === 'error' && <ErrorNote message={dossiers.error ?? ''} onRetry={dossiers.reload} />}
      {dossiers.status === 'loading' && selected.some(p => p.dossier) && <Skeleton lines={2} />}

      {scored && comparison && selected.length > 0 && (
        <>
          <Scorecard comparison={comparison} rows={scoreRows} selected={selected} scenario={scenario} diffOnly={diffOnly} />
          {selected.length >= 2 && <GapDrivers comparison={comparison} selected={selected} scenario={scenario} a={gapA} b={gapB} onPick={set} />}
          <h2>Product records and dossiers</h2>
        </>
      )}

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
              {otherRows.length === 0 && <tr><td colSpan={selected.length + 1} className="muted">{diffOnly ? 'No row differs between these products.' : 'Nothing to compare.'}</td></tr>}
              {otherRows.map(row => {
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
