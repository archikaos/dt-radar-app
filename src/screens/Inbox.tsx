import { useState } from 'react';
import { ProductPicker } from '../components/ProductPicker.tsx';
import type { PickedProduct } from '../components/ProductPicker.tsx';
import { CaptureMeta, CaptureText, useCaptureText } from '../components/Timeline.tsx';
import { Empty, PageHeader } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import { assignCaptureProducts, dismissInboxCapture } from '../lib/records.ts';
import { inboxOf } from '../lib/timeline.ts';
import type { IndexCapture } from '../lib/types.ts';
import { useApp } from '../state/store.tsx';

function CaptureCard({ capture }: { capture: IndexCapture }) {
  const app = useApp();
  const index = app.index;
  const { body, open, retry } = useCaptureText(capture.path);
  const [mode, setMode] = useState<'idle' | 'assign' | 'dismiss'>('idle');
  const [picked, setPicked] = useState<PickedProduct[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!index) return null;

  async function run(kind: 'assign' | 'dismiss') {
    if (!app.client) return;
    if (kind === 'assign' && !app.writeContext) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    if (kind === 'assign' && picked.length === 0) { setError('Choose at least one product.'); return; }
    setBusy(true);
    setError(null);
    try {
      const target = { captureId: capture.id, path: capture.path };
      const result = kind === 'assign' && app.writeContext
        ? await assignCaptureProducts(app.client, app.writeContext, { ...target, products: picked.map(p => p.id) })
        : await dismissInboxCapture(app.client, target);
      app.recordWrite(result);
      app.setNotice(kind === 'assign' ? 'Capture assigned. It is filed on the next workstation run.' : 'Capture dismissed.');
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  const reset = () => { setMode('idle'); setPicked([]); setError(null); };

  return (
    <li className="merge-entry capture-item">
      <h3>{capture.subject}</h3>
      <p><CaptureMeta capture={capture} /></p>
      {capture.excerpt && <p className="muted">{capture.excerpt}</p>}
      <details onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open) open(); }}>
        <summary>Full text</summary>
        <CaptureText body={body} retry={retry} />
      </details>
      {mode === 'idle' && (
        <div className="inline-actions">
          <button type="button" className="button primary" onClick={() => setMode('assign')}>Assign products</button>
          <button type="button" className="button" onClick={() => setMode('dismiss')}>Dismiss</button>
        </div>
      )}
      {mode === 'assign' && (
        <div>
          <ProductPicker products={index.products} value={picked} onChange={setPicked} label="Products this text is about" relevance={false} />
          <div className="inline-actions">
            <button type="button" className="button primary" disabled={busy || picked.length === 0} onClick={() => { void run('assign'); }}>{busy ? 'Saving...' : 'Assign'}</button>
            <button type="button" className="button" disabled={busy} onClick={reset}>Cancel</button>
          </div>
        </div>
      )}
      {mode === 'dismiss' && (
        <div>
          <p className="field-hint">The capture stays in the repository, leaves this list and is not filed.</p>
          <div className="inline-actions">
            <button type="button" className="button danger" disabled={busy} onClick={() => { void run('dismiss'); }}>{busy ? 'Saving...' : 'Dismiss capture'}</button>
            <button type="button" className="button" disabled={busy} onClick={reset}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div className="callout tone-bad" role="alert">{error}</div>}
    </li>
  );
}

/** Captures in which no product was recognised: assign them to products, or dismiss them. */
export function Inbox() {
  const { index } = useApp();
  if (!index) return null;
  const captures = inboxOf(index);
  return (
    <>
      <PageHeader title="Inbox">
        <p>
          Captured text in which no product was recognised. Assign each one to the products it is about, or dismiss it.
          The workstation reads it again on its next run and files the updates.
        </p>
      </PageHeader>
      <p className="result-count">{captures.length} not filed.</p>
      {captures.length === 0
        ? <Empty>No captures are waiting.</Empty>
        : <ul className="plain-list">{captures.map(capture => <CaptureCard key={capture.id} capture={capture} />)}</ul>}
    </>
  );
}
