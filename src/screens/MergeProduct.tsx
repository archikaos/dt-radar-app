import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MergePreviewView } from '../components/MergePreview.tsx';
import { SingleProductPicker } from '../components/ProductPicker.tsx';
import { Field, PageHeader } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import { commitMerge, previewMerge } from '../lib/records.ts';
import type { MergePreview } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { useApp } from '../state/store.tsx';
import { NotFound } from './NotFound.tsx';

/** Merge this product into another one: the other record is kept, this one is removed. */
export function MergeProduct() {
  const { id = '' } = useParams();
  const app = useApp();
  const navigate = useNavigate();
  const index = app.index;
  const product = index?.products.find(p => p.id === id);
  // ?keep=<id> preselects the product to keep (the Review queue links here for "Same product").
  const [params] = useSearchParams();
  const suggested = params.get('keep');
  const [keep, setKeep] = useState<string | null>(
    suggested && suggested !== id && index?.products.some(p => p.id === suggested) ? suggested : null,
  );
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'merge' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!index) return null;
  if (!product) return <NotFound what={`No product with the id "${id}" is in the index.`} />;
  const back = `/products/${encodeURIComponent(product.id)}`;
  const kept = keep ? index.products.find(p => p.id === keep) : undefined;

  const changed = (fn: () => void) => { fn(); setPreview(null); setError(null); };

  async function runPreview() {
    if (!app.client || !app.writeContext || !index || !product) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    if (!keep) { setError('Choose the product to keep.'); return; }
    setBusy('preview');
    setError(null);
    try {
      setPreview(await previewMerge(app.client, app.writeContext, index, { keep, removes: [product.id], ...(name.trim() ? { name: name.trim() } : {}), date: today() }));
    } catch (err) {
      setPreview(null);
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function merge() {
    if (!app.client || !preview) return;
    setBusy('merge');
    setError(null);
    try {
      const result = await commitMerge(app.client, preview);
      app.recordWrite(result);
      app.setNotice(`Merged into ${kept?.name ?? preview.input.keep}.`);
      navigate(`/products/${encodeURIComponent(preview.input.keep)}`);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title={`Merge ${product.name} into another product`} back={{ to: back, label: product.name }}>
        <p>
          The product you choose is kept; this record is removed. Its names become aliases of the kept product, its facets are combined,
          and its relations, notes, comparison columns and dossier move to the kept product. The removed record is kept in the kept
          product&apos;s legacy fields. Everything is one commit.
        </p>
      </PageHeader>
      <form className="form" onSubmit={event => { event.preventDefault(); void runPreview(); }} noValidate>
        <SingleProductPicker label="Product to keep" products={index.products} value={keep} exclude={[product.id]}
          onChange={next => changed(() => setKeep(next))} />
        <Field label="New name for the kept product (optional)" hint="Leave empty to keep its name. The old name becomes an alias.">
          {(fieldId, described) => (
            <input id={fieldId} type="text" value={name} placeholder={kept?.name ?? ''} aria-describedby={described}
              onChange={e => changed(() => setName(e.target.value))} />
          )}
        </Field>
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy !== null || !keep}>{busy === 'preview' ? 'Reading...' : 'Preview merge'}</button>
          <button type="button" className="button" onClick={() => navigate(back)}>Cancel</button>
        </div>
      </form>
      {preview && (
        <section aria-labelledby="merge-preview-heading">
          <h2 id="merge-preview-heading">Preview: {product.name} into {kept?.name ?? preview.input.keep}</h2>
          <div className="form-actions review-bar">
            <button type="button" className="button primary" disabled={busy !== null || preview.errors.length > 0} onClick={() => { void merge(); }}>
              {busy === 'merge' ? 'Merging...' : 'Confirm merge'}
            </button>
          </div>
          <MergePreviewView preview={preview} />
        </section>
      )}
    </>
  );
}
