import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ProductPicker } from '../components/ProductPicker.tsx';
import type { PickedProduct } from '../components/ProductPicker.tsx';
import { Field, Markdown, PageHeader } from '../components/ui.tsx';
import { config } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { humanize, splitLines } from '../lib/format.ts';
import { addNote } from '../lib/records.ts';
import type { NoteInput } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { clearDraft, loadDraft, saveDraft } from '../lib/storage.ts';
import { useApp } from '../state/store.tsx';

interface Draft {
  products: PickedProduct[];
  kind: string;
  date: string;
  title: string;
  attendees: string;
  trialStart: string;
  trialEnd: string;
  trialVersion: string;
  trialOutcome: string;
  quotedPrice: string;
  findings: string;
  followUps: string;
  body: string;
}

const blank = (kind: string): Draft => ({
  products: [], kind, date: today(), title: '', attendees: '', trialStart: '', trialEnd: '', trialVersion: '', trialOutcome: '',
  quotedPrice: '', findings: '', followUps: '', body: '',
});

function hasContent(draft: Draft): boolean {
  return [draft.title, draft.attendees, draft.findings, draft.followUps, draft.body, draft.quotedPrice].some(text => text.trim() !== '');
}

/** Commas separate attendees; when a line break or semicolon is used, commas stay inside an entry. */
export function parseAttendees(text: string): string[] {
  const separator = /[\n;]/.test(text) ? /[\n;]/ : /,/;
  return text.split(separator).map(part => part.trim()).filter(part => part !== '');
}

export function AddNote() {
  const app = useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const index = app.index;
  const kinds = index?.taxonomy?.enums.note_kind ?? [];
  const fromProduct = params.get('product');

  const [draft, setDraft] = useState<Draft>(() => {
    const stored = loadDraft<Draft>();
    const start = stored && typeof stored === 'object' && Array.isArray(stored.products) ? { ...blank(kinds[0] ?? ''), ...stored } : blank(kinds[0] ?? '');
    if (kinds.length > 0 && !kinds.includes(start.kind)) start.kind = kinds[0] ?? '';
    if (fromProduct && index?.products.some(p => p.id === fromProduct) && !start.products.some(p => p.id === fromProduct)) {
      start.products = [...start.products, { id: fromProduct, relevance: start.products.some(p => p.relevance === 'primary') ? 'mentioned' : 'primary' }];
    }
    return start;
  });
  const [restored] = useState(() => { const stored = loadDraft<Draft>(); return stored !== null && hasContent({ ...blank(''), ...stored }); });
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The unsent note survives a reload, a lost connection or a failed save.
  useEffect(() => {
    if (hasContent(draft) || draft.products.length > 0) saveDraft(draft);
  }, [draft]);

  const patch = (change: Partial<Draft>) => setDraft(current => ({ ...current, ...change }));
  const showTrial = (config.trialKinds as readonly string[]).includes(draft.kind);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app.client || !app.writeContext) { setError('The taxonomy is not loaded, so the note cannot be checked. Reload the index.'); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setError('You are offline. The draft is kept on this device; save it when you are back online.'); return; }
    if (draft.title.trim() === '') { setError('Enter a title.'); return; }
    if (draft.products.length === 0) { setError('Choose at least one product.'); return; }
    const input: NoteInput = {
      title: draft.title,
      kind: draft.kind,
      date: draft.date,
      products: draft.products,
      attendees: parseAttendees(draft.attendees),
      ...(showTrial && draft.trialStart
        ? { trial: { start: draft.trialStart, end: draft.trialEnd, version_tested: draft.trialVersion, outcome: draft.trialOutcome } }
        : {}),
      findings: splitLines(draft.findings),
      followUps: splitLines(draft.followUps),
      quotedPrice: draft.quotedPrice,
      body: draft.body,
    };
    setBusy(true);
    setError(null);
    try {
      const result = await addNote(app.client, app.writeContext, input);
      app.recordWrite(result);
      clearDraft();
      app.setNotice('Note saved.');
      const primary = draft.products.find(p => p.relevance === 'primary') ?? draft.products[0];
      navigate(primary ? `/products/${encodeURIComponent(primary.id)}?tab=notes` : '/products');
    } catch (err) {
      setError(`${describeError(err)} The draft is kept on this device.`);
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    clearDraft();
    setDraft(blank(kinds[0] ?? ''));
    setError(null);
  }

  if (!index) return null;

  return (
    <>
      <PageHeader title="Add note" />
      {restored && <div className="callout tone-info">An unsent draft was restored. <button type="button" className="button small" onClick={discard}>Discard draft</button></div>}
      <form className="form" onSubmit={event => { void submit(event); }} noValidate>
        <ProductPicker products={index.products} value={draft.products} onChange={products => patch({ products })} />
        <div className="field-row">
          <Field label="Kind">
            {id => (
              <select id={id} value={draft.kind} onChange={e => patch({ kind: e.target.value })}>
                {kinds.length === 0 && <option value="">No kinds in the taxonomy</option>}
                {kinds.map(kind => <option key={kind} value={kind}>{humanize(kind)}</option>)}
              </select>
            )}
          </Field>
          <Field label="Date">
            {id => <input id={id} type="date" value={draft.date} onChange={e => patch({ date: e.target.value })} required />}
          </Field>
        </div>
        <Field label="Title">
          {id => <input id={id} value={draft.title} onChange={e => patch({ title: e.target.value })} required />}
        </Field>
        <Field label="Attendees" hint="Separate with commas. To keep a comma inside an entry (Name, Organisation), put one attendee per line.">
          {(id, described) => <textarea id={id} rows={2} value={draft.attendees} onChange={e => patch({ attendees: e.target.value })} aria-describedby={described} />}
        </Field>

        {showTrial && (
          <fieldset>
            <legend>Trial</legend>
            <div className="field-row">
              <Field label="Start">{id => <input id={id} type="date" value={draft.trialStart} onChange={e => patch({ trialStart: e.target.value })} />}</Field>
              <Field label="End">{id => <input id={id} type="date" value={draft.trialEnd} onChange={e => patch({ trialEnd: e.target.value })} />}</Field>
            </div>
            <Field label="Version tested">{id => <input id={id} value={draft.trialVersion} onChange={e => patch({ trialVersion: e.target.value })} />}</Field>
            <Field label="Outcome" hint="One sentence. The trial block is saved only when a start date is set.">
              {(id, described) => <input id={id} value={draft.trialOutcome} onChange={e => patch({ trialOutcome: e.target.value })} aria-describedby={described} />}
            </Field>
          </fieldset>
        )}

        <Field label="Quoted price (optional)" hint="As quoted, for example: USD 120 per seat per year.">
          {(id, described) => <input id={id} value={draft.quotedPrice} onChange={e => patch({ quotedPrice: e.target.value })} aria-describedby={described} />}
        </Field>
        <Field label="Findings" hint="One per line: what was observed first-hand.">
          {(id, described) => <textarea id={id} rows={3} value={draft.findings} onChange={e => patch({ findings: e.target.value })} aria-describedby={described} />}
        </Field>
        <Field label="Follow-ups" hint="One per line.">
          {(id, described) => <textarea id={id} rows={3} value={draft.followUps} onChange={e => patch({ followUps: e.target.value })} aria-describedby={described} />}
        </Field>

        <div className="field">
          <div className="body-head">
            <label htmlFor="note-body">Body (Markdown)</label>
            <button type="button" className="button small" aria-pressed={preview} onClick={() => setPreview(p => !p)}>{preview ? 'Edit' : 'Preview'}</button>
          </div>
          <textarea id="note-body" rows={10} value={draft.body} onChange={e => patch({ body: e.target.value })} hidden={preview} />
          {preview && (draft.body.trim() === '' ? <p className="muted preview">Nothing to preview.</p> : <Markdown source={draft.body} className="preview" />)}
        </div>

        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Save note'}</button>
          <button type="button" className="button" onClick={() => navigate(-1)}>Cancel</button>
          <button type="button" className="button" onClick={discard}>Discard draft</button>
        </div>
      </form>
    </>
  );
}
