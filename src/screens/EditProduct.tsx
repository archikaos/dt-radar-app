import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ProductFacets } from '../components/ProductFacets.tsx';
import type { FacetValues } from '../components/ProductFacets.tsx';
import { Field, PageHeader } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import { humanize, splitList } from '../lib/format.ts';
import { editProduct } from '../lib/records.ts';
import type { IndexProduct, RadarIndex, Relation } from '../lib/types.ts';
import { useApp } from '../state/store.tsx';
import { NotFound } from './NotFound.tsx';

export function EditProduct() {
  const { id = '' } = useParams();
  const { index } = useApp();
  const product = index?.products.find(p => p.id === id);
  if (!index) return null;
  if (!product) return <NotFound what={`No product with the id "${id}" is in the index.`} />;
  return <EditForm key={product.id} product={product} index={index} />;
}

function EditForm({ product, index }: { product: IndexProduct; index: RadarIndex }) {
  const app = useApp();
  const navigate = useNavigate();
  const back = `/products/${encodeURIComponent(product.id)}`;
  const types = index.taxonomy?.types ?? [];
  const relationTypes = index.taxonomy?.enums.relation_type ?? [];
  const vendors = [...index.vendors].sort((a, b) => a.name.localeCompare(b.name));
  const others = index.products.filter(p => p.id !== product.id).sort((a, b) => a.name.localeCompare(b.name));

  const [primary, setPrimary] = useState(product.primary_subtype);
  const [secondary, setSecondary] = useState<string[]>(product.secondary_subtypes);
  const [vendor, setVendor] = useState(product.vendor);
  const [website, setWebsite] = useState(product.website ?? '');
  const [aliases, setAliases] = useState(product.aliases.join(', '));
  const [tags, setTags] = useState(product.tags.join(', '));
  const [relations, setRelations] = useState<Relation[]>(product.relations);
  const [facets, setFacets] = useState<FacetValues>({ summary: product.summary ?? '', studios: product.studios ?? [], adoption_scope: product.adoption_scope ?? '' });
  const [newType, setNewType] = useState(relationTypes[0] ?? '');
  const [newTarget, setNewTarget] = useState('');
  const [newNote, setNewNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameOf = (productId: string) => index.products.find(p => p.id === productId)?.name ?? productId;

  function addRelation() {
    if (newType === '' || newTarget === '') return;
    if (relations.some(r => r.type === newType && r.product === newTarget)) { setError('That relation is already listed.'); return; }
    setRelations([...relations, { type: newType, product: newTarget, ...(newNote.trim() ? { note: newNote.trim() } : {}) }]);
    setNewTarget('');
    setNewNote('');
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app.client || !app.writeContext) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await editProduct(app.client, app.writeContext, product.id, {
        primary_subtype: primary,
        secondary_subtypes: secondary,
        vendor,
        website,
        aliases: splitList(aliases),
        tags: splitList(tags),
        relations,
        summary: facets.summary,
        studios: facets.studios,
        adoption_scope: facets.adoption_scope,
      });
      app.recordWrite(result);
      app.setNotice('Product saved.');
      navigate(back);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={`Edit: ${product.name}`} back={{ to: back, label: product.name }} />
      <form className="form" onSubmit={event => { void submit(event); }} noValidate>
        <Field label="Primary subtype">
          {fieldId => (
            <select id={fieldId} value={primary} onChange={e => { setPrimary(e.target.value); setSecondary(secondary.filter(s => s !== e.target.value)); }}>
              {types.map(type => (
                <optgroup key={type.id} label={type.label}>
                  {type.subtypes.map(subtype => <option key={subtype.id} value={subtype.id}>{subtype.label}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </Field>
        <Field label="Secondary subtypes" hint="Choose any that also apply. On a desktop, hold Ctrl or Cmd to choose several.">
          {(fieldId, described) => (
            <select id={fieldId} multiple size={Math.min(8, types.reduce((n, t) => n + t.subtypes.length + 1, 0))} value={secondary} aria-describedby={described}
              onChange={e => setSecondary([...e.target.selectedOptions].map(o => o.value))}>
              {types.map(type => (
                <optgroup key={type.id} label={type.label}>
                  {type.subtypes.filter(s => s.id !== primary).map(subtype => <option key={subtype.id} value={subtype.id}>{subtype.label}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </Field>
        <ProductFacets value={facets} onChange={setFacets} taxonomy={index.taxonomy} />
        <Field label="Vendor">
          {fieldId => (
            <select id={fieldId} value={vendor} onChange={e => setVendor(e.target.value)}>
              {!vendors.some(v => v.id === vendor) && <option value={vendor}>{vendor} (not in the index)</option>}
              {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Website" hint="http or https address. Leave empty to remove it.">
          {(fieldId, described) => <input id={fieldId} type="url" inputMode="url" value={website} onChange={e => setWebsite(e.target.value)} aria-describedby={described} />}
        </Field>
        <Field label="Aliases" hint="Separate with commas.">
          {(fieldId, described) => <input id={fieldId} value={aliases} onChange={e => setAliases(e.target.value)} aria-describedby={described} />}
        </Field>
        <Field label="Tags" hint="Separate with commas.">
          {(fieldId, described) => <input id={fieldId} value={tags} onChange={e => setTags(e.target.value)} aria-describedby={described} />}
        </Field>

        <fieldset>
          <legend>Relations</legend>
          {relations.length === 0 && <p className="muted">None.</p>}
          <ul className="picked">
            {relations.map((relation, i) => (
              <li key={`${relation.type}:${relation.product}`}>
                <span className="picked-name">{humanize(relation.type)} {nameOf(relation.product)}{relation.note ? ` (${relation.note})` : ''}</span>
                <button type="button" className="button small" aria-label={`Remove relation to ${nameOf(relation.product)}`} onClick={() => setRelations(relations.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
          <div className="field-row">
            <Field label="Relation type">
              {fieldId => (
                <select id={fieldId} value={newType} onChange={e => setNewType(e.target.value)}>
                  {relationTypes.map(type => <option key={type} value={type}>{humanize(type)}</option>)}
                </select>
              )}
            </Field>
            <Field label="Other product">
              {fieldId => (
                <select id={fieldId} value={newTarget} onChange={e => setNewTarget(e.target.value)}>
                  <option value="">Choose a product</option>
                  {others.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </Field>
          </div>
          <Field label="Relation note (optional)">{fieldId => <input id={fieldId} value={newNote} onChange={e => setNewNote(e.target.value)} />}</Field>
          <button type="button" className="button" onClick={addRelation} disabled={newTarget === '' || newType === ''}>Add relation</button>
        </fieldset>

        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Save product'}</button>
          <button type="button" className="button" onClick={() => navigate(back)}>Cancel</button>
        </div>
      </form>
    </>
  );
}
