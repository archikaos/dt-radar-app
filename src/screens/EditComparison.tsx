// Create or edit a saved comparison set: products, criteria (rows), cells, scores, rubric and
// scenarios. Saved as one commit to data/comparisons/<id>.json; the draft survives a reload.

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Field, PageHeader, StateBadge } from '../components/ui.tsx';
import { describeError, ValidationError } from '../lib/client.ts';
import { humanize, stateLabel, valueToText } from '../lib/format.ts';
import { canonicalJson, cleanComparison, saveComparison } from '../lib/records.ts';
import { rubricOf } from '../lib/scorecard.ts';
import { slugify, truncateSlug, uniqueId } from '../lib/slug.ts';
import { clearSetDraft, loadSetDraft, saveSetDraft } from '../lib/storage.ts';
import type { Comparison, ComparisonCell, ComparisonRow, IndexProduct, RadarIndex, RubricStep } from '../lib/types.ts';
import { comparisonEnums, comparisonWarnings, validateComparison } from '../lib/validators.ts';
import { useApp } from '../state/store.tsx';
import { NotFound } from './NotFound.tsx';

interface StoredDraft { base: string; set: Comparison }

export function EditComparison() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { index } = useApp();
  if (!index) return null;
  if (id !== undefined) {
    const original = index.comparisons.find(c => c.id === id);
    if (!original) return <NotFound what={`No comparison set with the id "${id}" is in the index.`} />;
    return <SetEditor key={id} index={index} original={original} />;
  }
  return <SetEditor key="new" index={index} original={null} subtype={params.get('subtype') ?? ''} />;
}

function blankSet(index: RadarIndex, subtype: string): Comparison {
  const known = (index.taxonomy?.types ?? []).some(t => t.subtypes.some(s => s.id === subtype));
  const products = known
    ? index.products.filter(p => p.primary_subtype === subtype || p.secondary_subtypes.includes(subtype)).sort((a, b) => a.name.localeCompare(b.name)).map(p => p.id)
    : [];
  return { id: '', title: '', subtype: known ? subtype : '', products, status: 'active', rows: [] };
}

/** Text typed into a value field: empty is no value, true/false are yes/no values, the rest is text. */
export function parseCellValue(text: string): ComparisonCell['value'] {
  const value = text.trim();
  if (value === '') return null;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return text;
}
const valueInput = (value: ComparisonCell['value']): string => (value === null ? '' : String(value));

function nextRowId(rows: ComparisonRow[]): string {
  const taken = new Set(rows.map(r => r.id).filter((id): id is string => id !== undefined));
  for (let n = rows.length + 1; ; n++) if (!taken.has(`R${n}`)) return `R${n}`;
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

const intOrUndefined = (text: string): number | undefined => (text === '' ? undefined : Number(text));

function SetEditor({ index, original, subtype = '' }: { index: RadarIndex; original: Comparison | null; subtype?: string }) {
  const app = useApp();
  const navigate = useNavigate();
  const draftKey = original ? original.id : 'new';
  const base = original ? canonicalJson(original) : '';
  const taxonomy = index.taxonomy;
  const enums = comparisonEnums(taxonomy);

  const [restored, setRestored] = useState(false);
  const [set, setSet] = useState<Comparison>(() => {
    const stored = loadSetDraft<StoredDraft>(draftKey);
    if (stored && stored.base === base && stored.set && Array.isArray(stored.set.rows) && Array.isArray(stored.set.products)) {
      return stored.set;
    }
    return original ? structuredClone(original) : blankSet(index, subtype);
  });
  useEffect(() => {
    const stored = loadSetDraft<StoredDraft>(draftKey);
    if (stored && stored.base === base && canonicalJson(stored.set) !== canonicalJson(original ?? blankSet(index, subtype))) setRestored(true);
    // Only on first render.
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[] | null>(null);
  const [addProduct, setAddProduct] = useState('');

  const untouched = canonicalJson(set) === canonicalJson(original ?? blankSet(index, subtype));
  useEffect(() => {
    if (untouched) clearSetDraft(draftKey);
    else saveSetDraft(draftKey, { base, set } satisfies StoredDraft);
  }, [set, untouched, draftKey, base]);

  const takenIds = useMemo(() => new Set(index.comparisons.map(c => c.id)), [index.comparisons]);
  const newId = original ? original.id : (() => {
    const slug = truncateSlug(slugify(set.title), 100);
    return slug === '' ? '' : uniqueId(slug, takenIds);
  })();
  const record: Comparison = { ...set, id: newId };
  const context = { taxonomy: taxonomy ?? { types: [], statuses: [], enums: {} }, productIds: new Set(index.products.map(p => p.id)) };
  const liveProblems = problems === null ? null : validateComparison(cleanComparison(record), context);
  const warnings = comparisonWarnings(cleanComparison(record));

  const rubric = rubricOf(set, taxonomy);
  const defaultRubric = rubricOf({}, taxonomy);
  const nameOf = (id: string) => index.products.find(p => p.id === id)?.name ?? id;
  const sameSubtype = index.products.filter(p => !set.products.includes(p.id) && (p.primary_subtype === set.subtype || p.secondary_subtypes.includes(set.subtype)));
  const otherProducts = index.products.filter(p => !set.products.includes(p.id) && !sameSubtype.includes(p));
  const byName = (a: IndexProduct, b: IndexProduct) => a.name.localeCompare(b.name);
  const weighted = set.rows.some(row => row.weight !== undefined);

  const patch = (change: Partial<Comparison>) => setSet(current => ({ ...current, ...change }));
  const patchRow = (i: number, change: Partial<ComparisonRow>) => setSet(current => ({
    ...current, rows: current.rows.map((row, j) => (j === i ? { ...row, ...change } : row)),
  }));
  const setCell = (i: number, product: string, cell: ComparisonCell | null) => setSet(current => ({
    ...current,
    rows: current.rows.map((row, j) => {
      if (j !== i) return row;
      const cells = { ...row.cells };
      if (cell === null) delete cells[product];
      else cells[product] = cell;
      return { ...row, cells };
    }),
  }));
  const setOptional = <K extends keyof Comparison>(key: K, value: Comparison[K] | undefined) => setSet(current => {
    const next = { ...current };
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
    return next;
  });

  function removeProduct(id: string) {
    setSet(current => ({
      ...current,
      products: current.products.filter(p => p !== id),
      rows: current.rows.map(row => {
        const cells = { ...row.cells };
        delete cells[id];
        return { ...row, cells };
      }),
    }));
  }

  function discard() {
    clearSetDraft(draftKey);
    setSet(original ? structuredClone(original) : blankSet(index, subtype));
    setRestored(false);
    setProblems(null);
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app.client || !app.writeContext) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    if (!original && newId === '') { setError('Enter a title with at least one letter or digit; the id is derived from it.'); return; }
    const found = validateComparison(cleanComparison(record), app.writeContext);
    setProblems(found);
    if (found.length > 0) { setError('Fix the problems listed below, then save again.'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await saveComparison(app.client, app.writeContext, record, original);
      app.recordWrite(result);
      clearSetDraft(draftKey);
      app.setNotice('Comparison set saved.');
      navigate(`/compare?set=${encodeURIComponent(newId)}`);
    } catch (err) {
      if (err instanceof ValidationError) setProblems(err.problems);
      setError(`${describeError(err)} The draft is kept on this device.`);
    } finally {
      setBusy(false);
    }
  }

  const back = original ? `/compare?set=${encodeURIComponent(original.id)}` : `/compare${subtype ? `?subtype=${encodeURIComponent(subtype)}` : ''}`;
  const shown = liveProblems ?? [];

  return (
    <>
      <PageHeader title={original ? `Edit set: ${original.title}` : 'New comparison set'} back={{ to: back, label: 'Compare' }}>
        <p className="muted">Scores and weights are set by a person. Totals are computed and never stored.</p>
      </PageHeader>
      {restored && <div className="callout tone-info">An unsaved draft was restored. <button type="button" className="button small" onClick={discard}>Discard draft</button></div>}
      <form className="form" onSubmit={event => { void submit(event); }} noValidate>
        <Field label="Title" hint={original ? `Id: ${original.id}` : newId ? `Id: ${newId} (cannot be changed later)` : 'The id is derived from the title and cannot be changed later.'}>
          {(fieldId, described) => <input id={fieldId} value={set.title} onChange={e => patch({ title: e.target.value })} aria-describedby={described} required />}
        </Field>
        <div className="field-row">
          <Field label="Subtype">
            {fieldId => (
              <select id={fieldId} value={set.subtype} onChange={e => patch({ subtype: e.target.value })}>
                <option value="">Choose a subtype</option>
                {(taxonomy?.types ?? []).map(type => (
                  <optgroup key={type.id} label={type.label}>
                    {type.subtypes.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
          </Field>
          <Field label="Status">
            {fieldId => (
              <select id={fieldId} value={set.status} onChange={e => patch({ status: e.target.value })}>
                {enums.statuses.map(s => <option key={s} value={s}>{humanize(s)}</option>)}
              </select>
            )}
          </Field>
        </div>

        <fieldset>
          <legend>Products ({set.products.length})</legend>
          {set.products.length === 0 && <p className="muted">None yet. A set needs at least two.</p>}
          <ul className="picked">
            {set.products.map((id, i) => (
              <li key={id}>
                <span className="picked-name">{nameOf(id)}</span>
                <span className="inline-actions">
                  <button type="button" className="button small" aria-label={`Move ${nameOf(id)} left`} disabled={i === 0} onClick={() => patch({ products: move(set.products, i, i - 1) })}>Up</button>
                  <button type="button" className="button small" aria-label={`Move ${nameOf(id)} right`} disabled={i === set.products.length - 1} onClick={() => patch({ products: move(set.products, i, i + 1) })}>Down</button>
                  <button type="button" className="button small" aria-label={`Remove ${nameOf(id)}`} onClick={() => removeProduct(id)}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
          <div className="field-row">
            <Field label="Add a product" hint="Removing a product also removes its cells.">
              {(fieldId, described) => (
                <select id={fieldId} value={addProduct} onChange={e => setAddProduct(e.target.value)} aria-describedby={described}>
                  <option value="">Choose a product</option>
                  {sameSubtype.length > 0 && <optgroup label="Same subtype">{[...sameSubtype].sort(byName).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
                  <optgroup label="Other products">{[...otherProducts].sort(byName).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
                </select>
              )}
            </Field>
          </div>
          <button type="button" className="button" disabled={addProduct === ''} onClick={() => { patch({ products: [...set.products, addProduct] }); setAddProduct(''); }}>Add product</button>
        </fieldset>

        <fieldset>
          <legend>Scoring</legend>
          <div className="field-row">
            <Field label="Scored by (optional)">{fieldId => <input id={fieldId} value={set.scored_by ?? ''} onChange={e => setOptional('scored_by', e.target.value)} />}</Field>
            <Field label="Scored on (optional)">{fieldId => <input id={fieldId} type="date" value={set.scored_on ?? ''} onChange={e => setOptional('scored_on', e.target.value)} />}</Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={set.rubric !== undefined} onChange={e => setOptional('rubric', e.target.checked ? defaultRubric.map(step => ({ ...step })) : undefined)} />
            Own rubric for this set
          </label>
          {set.rubric === undefined
            ? <p className="muted">Default rubric: {defaultRubric.map(step => `${step.score} ${step.label}`).join(' · ')}</p>
            : (
              <>
                {set.rubric.map((step, i) => (
                  <div key={i} className="field-row">
                    <Field label={`Step ${i + 1} score`}>
                      {fieldId => (
                        <input id={fieldId} type="number" min={0} max={10} step={1} inputMode="numeric" value={String(step.score)}
                          onChange={e => patch({ rubric: (set.rubric as RubricStep[]).map((s, j) => (j === i ? { ...s, score: Number(e.target.value) } : s)) })} />
                      )}
                    </Field>
                    <Field label={`Step ${i + 1} label`}>
                      {fieldId => (
                        <input id={fieldId} value={step.label}
                          onChange={e => patch({ rubric: (set.rubric as RubricStep[]).map((s, j) => (j === i ? { ...s, label: e.target.value } : s)) })} />
                      )}
                    </Field>
                  </div>
                ))}
                <div className="inline-actions">
                  <button type="button" className="button small" onClick={() => {
                    const steps = set.rubric as RubricStep[];
                    const top = steps.length > 0 ? Math.max(...steps.map(s => s.score)) : -1;
                    patch({ rubric: [...steps, { score: Math.min(10, top + 1), label: '' }] });
                  }}>Add step</button>
                  <button type="button" className="button small" disabled={(set.rubric?.length ?? 0) <= 2} onClick={() => patch({ rubric: (set.rubric as RubricStep[]).slice(0, -1) })}>Remove last step</button>
                </div>
              </>
            )}

          <h3>Scenarios</h3>
          <p className="field-hint">A scenario counts promised scores instead of delivered ones.</p>
          {(set.scenarios ?? []).map((scenario, i) => (
            <div key={i} className="field-row">
              <Field label={`Scenario ${i + 1} title`}>
                {fieldId => <input id={fieldId} value={scenario.title} onChange={e => patch({ scenarios: (set.scenarios ?? []).map((s, j) => (j === i ? { ...s, title: e.target.value } : s)) })} />}
              </Field>
              <Field label={`Scenario ${i + 1} id`}>
                {fieldId => <input id={fieldId} value={scenario.id} autoCapitalize="none" onChange={e => patch({ scenarios: (set.scenarios ?? []).map((s, j) => (j === i ? { ...s, id: e.target.value } : s)) })} />}
              </Field>
              <button type="button" className="button small" onClick={() => setOptional('scenarios', (set.scenarios ?? []).filter((_, j) => j !== i))}>Remove scenario {i + 1}</button>
            </div>
          ))}
          <button type="button" className="button small" onClick={() => {
            const ids = new Set((set.scenarios ?? []).map(s => s.id));
            patch({ scenarios: [...(set.scenarios ?? []), { id: uniqueId('with-promises', ids), title: 'With promised capabilities', rule: 'promised' }] });
          }}>Add scenario</button>
        </fieldset>

        <h2>Criteria ({set.rows.length})</h2>
        {set.rows.map((row, i) => (
          <details key={i} className="set-row" open={row.feature === ''}>
            <summary>
              <span>{row.id ? `${row.id} ` : ''}{row.feature || 'New criterion'}</span>
              {row.weight !== undefined && <span className="muted">weight {row.weight}</span>}
            </summary>
            <div className="field-row">
              <Field label="Row id" hint="Short stable key, for example A1.">
                {(fieldId, described) => <input id={fieldId} value={row.id ?? ''} autoCapitalize="none" aria-describedby={described} onChange={e => patchRow(i, { id: e.target.value === '' ? undefined : e.target.value })} />}
              </Field>
              <Field label="Group">{fieldId => <input id={fieldId} value={row.group ?? ''} onChange={e => patchRow(i, { group: e.target.value === '' ? undefined : e.target.value })} />}</Field>
            </div>
            <Field label="Criterion">{fieldId => <input id={fieldId} value={row.feature} onChange={e => patchRow(i, { feature: e.target.value })} />}</Field>
            <div className="field-row">
              <Field label="Weight" hint={weighted ? 'Every row needs a weight once one has one.' : '0 (not needed) to 5 (essential).'}>
                {(fieldId, described) => (
                  <select id={fieldId} value={row.weight === undefined ? '' : String(row.weight)} aria-describedby={described} onChange={e => patchRow(i, { weight: intOrUndefined(e.target.value) })}>
                    <option value="">No weight</option>
                    {[0, 1, 2, 3, 4, 5].map(w => <option key={w} value={w}>{w}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Requirement">
                {fieldId => (
                  <select id={fieldId} value={row.requirement ?? ''} onChange={e => patchRow(i, { requirement: e.target.value === '' ? undefined : e.target.value })}>
                    <option value="">Not set</option>
                    {enums.requirements.map(r => <option key={r} value={r}>{humanize(r)}</option>)}
                  </select>
                )}
              </Field>
            </div>
            <Field label="Note on the criterion (optional)">{fieldId => <textarea id={fieldId} rows={2} value={row.note ?? ''} onChange={e => patchRow(i, { note: e.target.value === '' ? undefined : e.target.value })} />}</Field>

            {set.products.map(product => {
              const cell = row.cells[product];
              const name = nameOf(product);
              if (!cell) {
                return (
                  <div key={product} className="set-cell">
                    <span>{name}: <span className="muted">no cell</span></span>{' '}
                    <button type="button" className="button small" aria-label={`Add cell for ${name}`} onClick={() => setCell(i, product, { value: null, state: 'not-researched' })}>Add cell</button>
                  </div>
                );
              }
              const update = (change: Partial<ComparisonCell>) => {
                const next: ComparisonCell = { ...cell, ...change };
                for (const key of ['source', 'score', 'note', 'promised'] as const) if (next[key] === undefined || next[key] === '') delete next[key];
                setCell(i, product, next);
              };
              return (
                <details key={product} className="set-cell">
                  <summary>
                    <strong>{name}</strong>
                    <span>{cell.score === undefined ? '—' : `score ${cell.score}`}</span>
                    <StateBadge state={cell.state} />
                    {valueToText(cell.value) !== '' && <span className="muted">{valueToText(cell.value)}</span>}
                  </summary>
                  <Field label="Value" hint="Leave empty for no value; type true or false for a yes/no value.">
                    {(fieldId, described) => <input id={fieldId} value={valueInput(cell.value)} aria-describedby={described} onChange={e => update({ value: parseCellValue(e.target.value) })} />}
                  </Field>
                  <div className="field-row">
                    <Field label="Evidence state">
                      {fieldId => (
                        <select id={fieldId} value={cell.state} onChange={e => update({ state: e.target.value })}>
                          {!enums.states.includes(cell.state) && <option value={cell.state}>{stateLabel(cell.state)}</option>}
                          {enums.states.map(s => <option key={s} value={s}>{stateLabel(s)}</option>)}
                        </select>
                      )}
                    </Field>
                    <Field label="Score" hint={cell.state === 'not-researched' ? 'A not-researched cell cannot be scored.' : undefined}>
                      {(fieldId, described) => (
                        <select id={fieldId} value={cell.score === undefined ? '' : String(cell.score)} aria-describedby={described}
                          onChange={e => update({ score: intOrUndefined(e.target.value), ...(e.target.value === '' ? { promised: undefined } : {}) })}>
                          <option value="">Not scored</option>
                          {cell.score !== undefined && !rubric.some(step => step.score === cell.score) && <option value={cell.score}>{cell.score} (not on the rubric)</option>}
                          {rubric.map(step => <option key={step.score} value={step.score}>{step.score} {step.label}</option>)}
                        </select>
                      )}
                    </Field>
                  </div>
                  <Field label="Source (optional)" hint="A dossier claim (product#c-001), a note id or a URL.">
                    {(fieldId, described) => <input id={fieldId} value={cell.source ?? ''} autoCapitalize="none" aria-describedby={described} onChange={e => update({ source: e.target.value })} />}
                  </Field>
                  <Field label="Note on the score (optional)">{fieldId => <textarea id={fieldId} rows={2} value={cell.note ?? ''} onChange={e => update({ note: e.target.value })} />}</Field>
                  <label className="check">
                    <input type="checkbox" checked={cell.promised !== undefined} disabled={cell.score === undefined && cell.promised === undefined}
                      onChange={e => {
                        const higher = rubric.find(step => step.score > (cell.score ?? -1));
                        update({ promised: e.target.checked ? { score: higher?.score ?? (cell.score ?? 0) + 1, basis: enums.bases[0] ?? 'contract' } : undefined });
                      }} />
                    Promised score {cell.score === undefined && <span className="muted">(score the cell first)</span>}
                  </label>
                  {cell.promised && (
                    <div className="field-row">
                      <Field label="Promised score">
                        {fieldId => (
                          <select id={fieldId} value={String(cell.promised?.score)} onChange={e => update({ promised: { ...(cell.promised as NonNullable<ComparisonCell['promised']>), score: Number(e.target.value) } })}>
                            {!rubric.some(step => step.score === cell.promised?.score) && <option value={cell.promised?.score}>{cell.promised?.score} (not on the rubric)</option>}
                            {rubric.map(step => <option key={step.score} value={step.score}>{step.score} {step.label}</option>)}
                          </select>
                        )}
                      </Field>
                      <Field label="Basis">
                        {fieldId => (
                          <select id={fieldId} value={cell.promised?.basis} onChange={e => update({ promised: { ...(cell.promised as NonNullable<ComparisonCell['promised']>), basis: e.target.value } })}>
                            {enums.bases.map(b => <option key={b} value={b}>{humanize(b)}</option>)}
                          </select>
                        )}
                      </Field>
                      <Field label="Recorded in (optional)">
                        {fieldId => <input id={fieldId} value={cell.promised?.ref ?? ''} onChange={e => update({ promised: { ...(cell.promised as NonNullable<ComparisonCell['promised']>), ref: e.target.value } })} />}
                      </Field>
                      <Field label="Expected (optional)" hint="As stated, for example 2026-Q3.">
                        {(fieldId, described) => <input id={fieldId} value={cell.promised?.expected ?? ''} aria-describedby={described} onChange={e => update({ promised: { ...(cell.promised as NonNullable<ComparisonCell['promised']>), expected: e.target.value } })} />}
                      </Field>
                    </div>
                  )}
                  <button type="button" className="button small" aria-label={`Remove cell for ${name}`} onClick={() => setCell(i, product, null)}>Remove cell</button>
                </details>
              );
            })}

            <div className="inline-actions">
              <button type="button" className="button small" disabled={i === 0} onClick={() => patch({ rows: move(set.rows, i, i - 1) })}>Move up</button>
              <button type="button" className="button small" disabled={i === set.rows.length - 1} onClick={() => patch({ rows: move(set.rows, i, i + 1) })}>Move down</button>
              <button type="button" className="button small danger" onClick={() => patch({ rows: set.rows.filter((_, j) => j !== i) })}>Remove criterion</button>
            </div>
          </details>
        ))}
        <button type="button" className="button" onClick={() => patch({
          rows: [...set.rows, { id: nextRowId(set.rows), feature: '', ...(weighted ? { weight: 3 } : {}), cells: {} }],
        })}>Add criterion</button>

        <Field label="Notes on the set (optional)">{fieldId => <textarea id={fieldId} rows={3} value={set.notes ?? ''} onChange={e => setOptional('notes', e.target.value)} />}</Field>

        {warnings.length > 0 && <div className="callout tone-warn" role="status"><ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        {shown.length > 0 && (
          <div className="callout tone-bad" role="alert">
            <strong>Problems ({shown.length})</strong>
            <ul className="error-list">{shown.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </div>
        )}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Save set'}</button>
          <button type="button" className="button" onClick={() => navigate(back)}>Cancel</button>
          {!untouched && <button type="button" className="button" onClick={discard}>Discard changes</button>}
        </div>
      </form>
    </>
  );
}
