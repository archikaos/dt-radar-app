import { useState } from 'react';
import { MergePreviewView } from '../components/MergePreview.tsx';
import { Chip, Empty, ErrorNote, Field, PageHeader, ProductLink, Skeleton } from '../components/ui.tsx';
import { config, paths } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { humanize } from '../lib/format.ts';
import { entryTag, isOpenEntry } from '../lib/merge.ts';
import type { PlanEntry } from '../lib/merge.ts';
import { declineMerge, mergeProductsNow, previewMerge, readMergePlan } from '../lib/records.ts';
import type { MergePreview } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { useApp, useAsync } from '../state/store.tsx';

function EntryCard({ entry, i, onDone }: { entry: PlanEntry; i: number; onDone(): void }) {
  const app = useApp();
  const index = app.index;
  const [keep, setKeep] = useState(entry.products[0] ?? '');
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'preview' | 'apply' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!index) return null;
  const mergeable = entry.products.length > 1;
  const nameOf = (id: string) => index.products.find(p => p.id === id)?.name ?? id;
  const input = () => ({
    keep, removes: entry.products.filter(id => id !== keep), ...(name.trim() ? { name: name.trim() } : {}), date: today(),
    plan: { index: i, products: entry.products },
  });

  async function run(kind: 'preview' | 'apply' | 'decline') {
    if (!app.client || !app.writeContext || !index) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'preview') {
        setPreview(await previewMerge(app.client, app.writeContext, index, input()));
      } else if (kind === 'apply') {
        const { preview: next, write } = await mergeProductsNow(app.client, app.writeContext, index, input());
        setPreview(next);
        if (write) {
          app.recordWrite(write);
          app.setNotice(`Entry ${i + 1}: merged into ${nameOf(keep)}.`);
          onDone();
        }
      } else {
        const write = await declineMerge(app.client, { index: i, products: entry.products, reason, date: today() });
        app.recordWrite(write);
        app.setNotice(`Entry ${i + 1}: recorded that the products stay separate.`);
        onDone();
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  const changed = (fn: () => void) => { fn(); setPreview(null); setError(null); };

  return (
    <li className="merge-entry">
      <h3>
        {i + 1}. {humanize(entry.kind)} <Chip tone={entryTag(entry) === 'merge' ? 'info' : 'muted'}>{entryTag(entry) === 'merge' ? 'Merge' : 'Review'}</Chip>
      </h3>
      <p>{entry.products.map((id, n) => <span key={id}>{n > 0 && ', '}<ProductLink id={id} products={index.products} /></span>)}</p>
      <p className="muted">{entry.proposal}</p>
      {mergeable && (
        <div className="field-row">
          <Field label="Keep">
            {fieldId => (
              <select id={fieldId} value={keep} onChange={e => changed(() => setKeep(e.target.value))}>
                {entry.products.map(id => <option key={id} value={id}>{nameOf(id)}</option>)}
              </select>
            )}
          </Field>
          <Field label="New name (optional)">
            {fieldId => <input id={fieldId} type="text" value={name} placeholder={nameOf(keep)} onChange={e => changed(() => setName(e.target.value))} />}
          </Field>
        </div>
      )}
      {!mergeable && <p className="field-hint">This entry names one product; it is not a merge. Edit the record by hand, or decline the entry.</p>}
      <div className="inline-actions">
        {mergeable && (
          <>
            <button type="button" className="button" disabled={busy !== null} onClick={() => { void run('preview'); }}>{busy === 'preview' ? 'Reading...' : 'Preview'}</button>
            <button type="button" className="button primary" disabled={busy !== null} onClick={() => { void run('apply'); }}>{busy === 'apply' ? 'Merging...' : `Apply: keep ${nameOf(keep)}`}</button>
          </>
        )}
        {!declining && <button type="button" className="button" disabled={busy !== null} onClick={() => setDeclining(true)}>Decline</button>}
      </div>
      {declining && (
        <div>
          <Field label="Reason for keeping them separate" hint="Required. It is stored in the merge plan.">
            {(fieldId, described) => <textarea id={fieldId} rows={2} value={reason} aria-describedby={described} onChange={e => setReason(e.target.value)} />}
          </Field>
          <div className="inline-actions">
            <button type="button" className="button danger" disabled={busy !== null || reason.trim() === ''} onClick={() => { void run('decline'); }}>
              {busy === 'decline' ? 'Saving...' : 'Record: keep separate'}
            </button>
            <button type="button" className="button" onClick={() => { setDeclining(false); setReason(''); }}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div className="callout tone-bad" role="alert">{error}</div>}
      {preview && <MergePreviewView preview={preview} />}
    </li>
  );
}

/** Open entries of the merge plan the migration wrote, to merge or decline one at a time. */
export function Duplicates() {
  const { index, client } = useApp();
  const plan = useAsync(() => (client ? readMergePlan(client) : Promise.resolve({ exists: false, entries: [] as PlanEntry[] })), [client]);
  if (!index) return null;
  const entries = plan.data?.entries ?? [];
  const open = entries.map((entry, i) => ({ entry, i })).filter(({ entry }) => isOpenEntry(entry));
  const decided = entries.map((entry, i) => ({ entry, i })).filter(({ entry }) => !isOpenEntry(entry));

  return (
    <>
      <PageHeader title="Duplicates" back={{ to: '/settings', label: 'Settings' }} actions={<button type="button" className="button" onClick={plan.reload}>Reload</button>}>
        <p>
          Entries of the merge plan (<span className="mono">{paths.mergePlan}</span>) that are not decided yet. Apply merges the products
          into the one you keep, in one commit on {config.mainBranch}; Decline records that they stay separate. To merge products that
          are not in the plan, use Merge into... on a product page.
        </p>
      </PageHeader>
      {plan.status === 'loading' && !plan.data && <Skeleton lines={4} />}
      {plan.status === 'error' && <ErrorNote message={plan.error ?? ''} onRetry={plan.reload} />}
      {plan.data && !plan.data.exists && <Empty>The repository has no merge plan.</Empty>}
      {plan.data?.exists && (
        <>
          <p className="result-count">{open.length} open of {entries.length}.</p>
          {open.length === 0 ? <Empty>Every entry is decided.</Empty> : (
            <ul className="plain-list">
              {open.map(({ entry, i }) => <EntryCard key={`${i}-${entry.products.join(',')}`} entry={entry} i={i} onDone={plan.reload} />)}
            </ul>
          )}
          {decided.length > 0 && (
            <details>
              <summary>Decided ({decided.length})</summary>
              <ul className="plain-list">
                {decided.map(({ entry, i }) => (
                  <li key={i}>
                    {i + 1}. {humanize(entry.kind)}: {entry.products.join(', ')}{' '}
                    <span className="muted">
                      {entry.decision === 'kept-separate' ? `kept separate${entry.reason ? ` (${entry.reason})` : ''}` : `merged${entry.kept ? `, kept ${entry.kept}` : ''}`}
                      {entry.decided_on ? `, ${entry.decided_on}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </>
  );
}
