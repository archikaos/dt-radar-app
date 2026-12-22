// Summary, studios and adoption scope: the optional facets shared by the new-product and edit forms.
// Allowed studios and scopes come from the taxonomy in the index.

import { Field } from './ui.tsx';
import { humanize } from '../lib/format.ts';
import type { Taxonomy } from '../lib/types.ts';
import { SUMMARY_MAX } from '../lib/validators.ts';

export interface FacetValues { summary: string; studios: string[]; adoption_scope: string }

export function ProductFacets({ value, onChange, taxonomy }: { value: FacetValues; onChange(next: FacetValues): void; taxonomy: Taxonomy | null }) {
  const studios = taxonomy?.enums.studio ?? [];
  const scopes = taxonomy?.enums.adoption_scope ?? [];
  const over = value.summary.trim().length > SUMMARY_MAX;
  const toggle = (id: string) => onChange({ ...value, studios: value.studios.includes(id) ? value.studios.filter(s => s !== id) : [...value.studios, id] });
  return (
    <>
      <Field label="Summary (optional)" hint="Two or three sentences on what the product does: functions, not benefits.">
        {(fieldId, described) => (
          <>
            <textarea id={fieldId} rows={3} value={value.summary} aria-describedby={described} onChange={e => onChange({ ...value, summary: e.target.value })} />
            <p className={`char-count${over ? ' over' : ''}`} aria-live="polite">{value.summary.trim().length} / {SUMMARY_MAX}</p>
          </>
        )}
      </Field>
      {studios.length > 0 && (
        <fieldset>
          <legend>Studios</legend>
          {studios.map(id => (
            <label key={id} className="check"><input type="checkbox" checked={value.studios.includes(id)} onChange={() => toggle(id)} /> {humanize(id)}</label>
          ))}
        </fieldset>
      )}
      {scopes.length > 0 && (
        <Field label="Adoption scope" hint="How widely the product must be adopted before it delivers value.">
          {(fieldId, described) => (
            <select id={fieldId} value={value.adoption_scope} aria-describedby={described} onChange={e => onChange({ ...value, adoption_scope: e.target.value })}>
              <option value="">Not recorded</option>
              {value.adoption_scope !== '' && !scopes.includes(value.adoption_scope) && <option value={value.adoption_scope}>{humanize(value.adoption_scope)}</option>}
              {scopes.map(id => <option key={id} value={id}>{humanize(id)}</option>)}
            </select>
          )}
        </Field>
      )}
    </>
  );
}
