import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ProductFacets } from '../components/ProductFacets.tsx';
import type { FacetValues } from '../components/ProductFacets.tsx';
import { Field, PageHeader, StatusBadge } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import { findNearDuplicates } from '../lib/filters.ts';
import { createProduct } from '../lib/records.ts';
import { slugify, today, uniqueId } from '../lib/slug.ts';
import { isHttpUrl } from '../lib/validators.ts';
import { useApp } from '../state/store.tsx';

const NEW_VENDOR = '__new__';

export function NewProduct() {
  const app = useApp();
  const navigate = useNavigate();
  const index = app.index;
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [vendor, setVendor] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorWebsite, setVendorWebsite] = useState('');
  const [trigger, setTrigger] = useState('');
  const [facets, setFacets] = useState<FacetValues>({ summary: '', studios: [], adoption_scope: '' });
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const products = index?.products ?? [];
  const duplicates = useMemo(() => findNearDuplicates(products, name, url), [products, name, url]);
  const vendors = useMemo(() => [...(index?.vendors ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [index]);
  if (!index) return null;

  const slug = slugify(name);
  const id = slug === '' ? '' : uniqueId(slug, new Set(products.map(p => p.id)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app.client || !app.writeContext) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    if (name.trim() === '') { setError('Enter the product name.'); return; }
    if (url.trim() !== '' && !isHttpUrl(url.trim())) { setError('The URL must start with http:// or https:// and contain no spaces.'); return; }
    if (vendor === '') { setError('Choose a vendor, or choose "New vendor" and enter its name.'); return; }
    if (vendor === NEW_VENDOR && vendorName.trim() === '') { setError('Enter the name of the new vendor.'); return; }
    if (vendor === NEW_VENDOR && vendorWebsite.trim() !== '' && !isHttpUrl(vendorWebsite.trim())) { setError('The vendor website must start with http:// or https://.'); return; }
    if (duplicates.length > 0 && !confirmed) { setError('Similar products exist. Tick the box to confirm this is a different product.'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await createProduct(app.client, app.writeContext, {
        name,
        url,
        ...(vendor === NEW_VENDOR ? { newVendorName: vendorName, newVendorWebsite: vendorWebsite } : { vendorId: vendor }),
        triggerNote: trigger,
        summary: facets.summary,
        studios: facets.studios,
        adoption_scope: facets.adoption_scope,
      }, new Date(), today());
      app.recordWrite(result);
      app.setNotice('Product added and evaluation requested.');
      const created = result.products[0];
      navigate(created ? `/products/${encodeURIComponent(created.id)}` : '/products');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New product" back={{ to: '/products', label: 'Products' }}>
        <p className="muted">Saving creates the product record and an evaluation request in one commit. The evaluation runs on the workstation and its result appears in the review queue.</p>
      </PageHeader>
      <form className="form" onSubmit={event => { void submit(event); }} noValidate>
        <Field label="Product name" hint={id ? `Id: ${id} (cannot be changed later)` : 'The id is derived from the name and cannot be changed later.'}>
          {(fieldId, described) => <input id={fieldId} value={name} onChange={e => { setName(e.target.value); setConfirmed(false); }} aria-describedby={described} required />}
        </Field>
        <Field label="Product URL" hint="The product page, starting with https://.">
          {(fieldId, described) => <input id={fieldId} type="url" inputMode="url" value={url} onChange={e => setUrl(e.target.value)} aria-describedby={described} autoCapitalize="none" />}
        </Field>

        {duplicates.length > 0 && (
          <div className="callout tone-warn" role="status">
            <strong>Similar products already exist</strong>
            <ul>
              {duplicates.map(p => (
                <li key={p.id}><Link to={`/products/${encodeURIComponent(p.id)}`}>{p.name}</Link> <span className="muted">{p.vendor_name ?? p.vendor}</span> <StatusBadge status={p.status} taxonomy={index.taxonomy} /></li>
              ))}
            </ul>
            <label className="check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> This is a different product</label>
          </div>
        )}

        <Field label="Vendor" hint="If the vendor is not known yet, add a new vendor named after the product; the evaluation proposes the right one.">
          {(fieldId, described) => (
            <select id={fieldId} value={vendor} onChange={e => setVendor(e.target.value)} aria-describedby={described}>
              <option value="">Choose a vendor</option>
              <option value={NEW_VENDOR}>New vendor...</option>
              {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          )}
        </Field>
        {vendor === NEW_VENDOR && (
          <div className="field-row">
            <Field label="New vendor name">{fieldId => <input id={fieldId} value={vendorName} onChange={e => setVendorName(e.target.value)} />}</Field>
            <Field label="Vendor website (optional)">{fieldId => <input id={fieldId} type="url" inputMode="url" value={vendorWebsite} onChange={e => setVendorWebsite(e.target.value)} autoCapitalize="none" />}</Field>
          </div>
        )}
        <ProductFacets value={facets} onChange={setFacets} taxonomy={index.taxonomy} />
        <Field label="Why look at it (optional)" hint="Stored with the evaluation request. It stays in the repository and is never used in a search.">
          {(fieldId, described) => <textarea id={fieldId} rows={3} value={trigger} onChange={e => setTrigger(e.target.value)} aria-describedby={described} />}
        </Field>
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Add product and request evaluation'}</button>
          <button type="button" className="button" onClick={() => navigate('/products')}>Cancel</button>
        </div>
      </form>
    </>
  );
}
