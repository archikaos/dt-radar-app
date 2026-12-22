import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Dossier } from '../components/Dossier.tsx';
import { Chip, Empty, ErrorNote, PageHeader, ProductLink, Skeleton, StateBadge } from '../components/ui.tsx';
import { config } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { subtypeIndex } from '../lib/filters.ts';
import { formatDateTime, humanize, statusDef, valueToText } from '../lib/format.ts';
import { loadDossier } from '../lib/load.ts';
import { acceptEvaluation, productIdOfBranch, proposedCellRows, rejectEvaluation } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { useApp, useAsync } from '../state/store.tsx';

const branchLink = (name: string) => `/review/branch?ref=${encodeURIComponent(name)}`;

export function ReviewQueue() {
  const { index, client } = useApp();
  const branches = useAsync(() => (client ? client.listBranches(config.evalBranchPrefix) : Promise.resolve([])), [client]);
  if (!index) return null;
  const requests = [...index.eval_requests].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const queued = requests.filter(r => r.state === 'queued');
  const done = requests.filter(r => r.state !== 'queued');

  return (
    <>
      <PageHeader title="Review queue" actions={<button type="button" className="button" onClick={branches.reload}>Reload</button>} />

      <section aria-labelledby="pending-heading">
        <h2 id="pending-heading">Evaluations awaiting review</h2>
        {branches.status === 'loading' && <Skeleton lines={2} />}
        {branches.status === 'error' && <ErrorNote message={branches.error ?? ''} onRetry={branches.reload} />}
        {branches.status === 'ready' && (branches.data?.length ?? 0) === 0 && <Empty>No evaluation branch is waiting.</Empty>}
        {branches.status === 'ready' && (branches.data?.length ?? 0) > 0 && (
          <ul className="card-list">
            {branches.data?.map(branch => (
              <li key={branch.name}>
                <Link to={branchLink(branch.name)} className="product-name">{branch.name}</Link>
                <Chip tone="warn">Pending review</Chip>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="queued-heading">
        <h2 id="queued-heading">Requests queued ({queued.length})</h2>
        {queued.length === 0 ? <Empty>No request is waiting for the workstation.</Empty> : (
          <ul className="card-list">
            {queued.map(request => (
              <li key={request.id}>
                <div>
                  <ProductLink id={request.product} products={index.products} />
                  <div className="muted">Requested {formatDateTime(request.requested_at)}{request.trigger_note ? ` - ${request.trigger_note}` : ''}</div>
                </div>
                <Chip tone="info">Queued</Chip>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="done-heading">
        <h2 id="done-heading">Requests done ({done.length})</h2>
        {done.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="card-list">
            {done.map(request => (
              <li key={request.id}>
                <div>
                  <ProductLink id={request.product} products={index.products} />
                  <div className="muted">Requested {formatDateTime(request.requested_at)}</div>
                </div>
                <Chip tone="good">Done</Chip>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

const EXPECTED_PATH = /^data\/(dossiers|products|vendors)\/[a-z0-9-]+\.json$/;
const cellKey = (set: string, row: string) => `${set}\u0000${row}`;

export function ReviewBranch() {
  const app = useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const branch = params.get('ref') ?? '';
  const { client, index } = app;
  const valid = branch.startsWith(config.evalBranchPrefix);

  const loaded = useAsync(async () => {
    if (!client || !valid) return null;
    let changed: string[] = [];
    try { changed = await client.changedFiles(config.mainBranch, branch); } catch { changed = []; }
    const productId = productIdOfBranch(branch, changed);
    const dossier = productId ? await loadDossier(client, productId, { ref: branch }) : null;
    return { changed, productId, dossier };
  }, [client, branch, valid]);

  const [applyStatus, setApplyStatus] = useState(true);
  const [applySubtype, setApplySubtype] = useState(true);
  const [skipRelated, setSkipRelated] = useState<number[]>([]);
  const [skipCells, setSkipCells] = useState<string[]>([]);
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!index) return null;
  if (!valid) return <ErrorNote message={`"${branch}" is not an evaluation branch.`} />;
  const data = loaded.data;
  const dossier = data?.dossier ?? null;
  const proposed = dossier?.proposed ?? {};
  const subtypes = subtypeIndex(index.taxonomy);
  const product = data?.productId ? index.products.find(p => p.id === data.productId) : undefined;
  const unexpected = (data?.changed ?? []).filter(path => !EXPECTED_PATH.test(path));
  const statusKnown = proposed.status !== undefined && (index.taxonomy?.statuses.some(s => s.id === proposed.status) ?? false);
  const subtypeKnown = proposed.primary_subtype !== undefined && subtypes.has(proposed.primary_subtype);
  const related = proposed.related ?? [];
  const relatedUsable = (i: number) => {
    const item = related[i];
    return Boolean(item && index.products.some(p => p.id === item.product) && (index.taxonomy?.enums.relation_type ?? []).includes(item.type));
  };

  const cellRows = data?.productId ? proposedCellRows(proposed, data.productId, index.comparisons) : [];

  async function accept() {
    if (!client || !app.writeContext || !data?.productId || !dossier) return;
    setBusy('accept');
    setError(null);
    try {
      const result = await acceptEvaluation(client, app.writeContext, {
        branch,
        productId: data.productId,
        proposed,
        selection: {
          status: applyStatus && statusKnown,
          subtype: applySubtype && subtypeKnown,
          related: related.map((_, i) => i).filter(i => !skipRelated.includes(i) && relatedUsable(i)),
          cells: cellRows.filter(c => c.usable && !skipCells.includes(cellKey(c.set, c.row))).map(c => ({ set: c.set, row: c.row })),
        },
        date: today(),
      });
      if (result.write) app.recordWrite(result.write);
      const skippedNote = result.skipped.length > 0 ? ` ${result.skipped.length} proposed cell(s) were skipped: ${result.skipped.join('; ')}.` : '';
      app.setNotice(`${result.warning ?? 'Evaluation accepted.'}${skippedNote}`);
      navigate(result.warning ? '/review' : `/products/${encodeURIComponent(data.productId)}`);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    if (!client) return;
    setBusy('reject');
    setError(null);
    try {
      await rejectEvaluation(client, branch);
      app.setNotice('Evaluation rejected; the branch was deleted.');
      navigate('/review');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Review evaluation" back={{ to: '/review', label: 'Review queue' }}>
        <p className="muted">Branch {branch}{product ? <> · product <ProductLink id={product.id} products={index.products} /></> : data?.productId ? ` · product ${data.productId} (new)` : ''}</p>
      </PageHeader>

      {loaded.status === 'loading' && <Skeleton lines={8} />}
      {loaded.status === 'error' && <ErrorNote message={loaded.error ?? ''} onRetry={loaded.reload} />}
      {loaded.status === 'ready' && !dossier && (
        <ErrorNote message="No dossier file was found on this branch, so there is nothing to accept. You can still reject (delete) the branch." />
      )}

      {unexpected.length > 0 && (
        <div className="callout tone-bad" role="alert">
          <strong>This branch changes files an evaluation should not touch.</strong> Accepting merges them too. Check them in the repository first.
          <ul>{unexpected.map(path => <li key={path}>{path}</li>)}</ul>
        </div>
      )}

      {dossier && (
        <>
          <Dossier dossier={dossier} form={index.form} taxonomy={index.taxonomy} products={index.products} pendingReview hideProposed />

          <section className="review-actions" aria-labelledby="proposals-heading">
            <h2 id="proposals-heading">Proposed changes to the product record</h2>
            {!proposed.status && !proposed.primary_subtype && related.length === 0 && cellRows.length === 0 && <p className="muted">The agent proposed no changes.</p>}
            {proposed.status && (
              <label className="check">
                <input type="checkbox" checked={applyStatus && statusKnown} disabled={!statusKnown} onChange={e => setApplyStatus(e.target.checked)} />
                Set status to <strong>{statusDef(index.taxonomy, proposed.status).label}</strong>
                {product && <span className="muted"> (now {statusDef(index.taxonomy, product.status).label})</span>}
                {!statusKnown && <span className="muted"> - not a status in the taxonomy</span>}
              </label>
            )}
            {proposed.primary_subtype && (
              <label className="check">
                <input type="checkbox" checked={applySubtype && subtypeKnown} disabled={!subtypeKnown} onChange={e => setApplySubtype(e.target.checked)} />
                Set subtype to <strong>{subtypes.get(proposed.primary_subtype)?.label ?? proposed.primary_subtype}</strong>
                {!subtypeKnown && <span className="muted"> - not a subtype in the taxonomy</span>}
              </label>
            )}
            {related.map((item, i) => (
              <label key={i} className="check">
                <input type="checkbox" checked={!skipRelated.includes(i) && relatedUsable(i)} disabled={!relatedUsable(i)}
                  onChange={e => setSkipRelated(e.target.checked ? skipRelated.filter(x => x !== i) : [...skipRelated, i])} />
                Add relation: {humanize(String(item.type))} <ProductLink id={item.product} products={index.products} />
                {item.note && <span className="muted"> ({item.note})</span>}
              </label>
            ))}
            {cellRows.length > 0 && (
              <>
                <h3>Proposed comparison cells</h3>
                <p className="muted">Accepting replaces the value, state and source of each ticked cell. Scores and notes are kept.</p>
                {cellRows.map(c => {
                  const key = cellKey(c.set, c.row);
                  return (
                    <label key={key} className="check">
                      <input type="checkbox" checked={c.usable && !skipCells.includes(key)} disabled={!c.usable}
                        onChange={e => setSkipCells(e.target.checked ? skipCells.filter(x => x !== key) : [...skipCells, key])} />
                      <span>
                        <strong>{c.setTitle}</strong> / {c.feature ?? c.row}: {valueToText(c.cell.value) || <span className="muted">no value</span>} <StateBadge state={c.cell.state} />
                        <span className="muted"> source {c.cell.source}; now {c.current ? (valueToText(c.current.value) || 'no value') : 'no cell'}</span>
                        {c.addsProduct && <span className="muted"> - adds {product?.name ?? data?.productId} to {c.setTitle}</span>}
                        {!c.usable && <span className="muted"> - skipped: {c.reason}</span>}
                      </span>
                    </label>
                  );
                })}
              </>
            )}
            {proposed.vendor && <p className="muted">Proposed vendor: {proposed.vendor.name}. Vendor changes are not applied here; edit the product after accepting.</p>}
          </section>
        </>
      )}

      {error && <div className="callout tone-bad" role="alert">{error}</div>}

      {loaded.status === 'ready' && (
        <div className="form-actions">
          {dossier && <button type="button" className="button primary" disabled={busy !== null} onClick={() => { void accept(); }}>{busy === 'accept' ? 'Accepting...' : 'Accept'}</button>}
          {!confirmReject && <button type="button" className="button danger" disabled={busy !== null} onClick={() => setConfirmReject(true)}>Reject</button>}
          {confirmReject && (
            <span className="confirm" role="group" aria-label="Confirm rejection">
              Delete branch {branch}? Nothing else is written.
              <button type="button" className="button danger" disabled={busy !== null} onClick={() => { void reject(); }}>{busy === 'reject' ? 'Deleting...' : 'Yes, delete it'}</button>
              <button type="button" className="button" disabled={busy !== null} onClick={() => setConfirmReject(false)}>Keep it</button>
            </span>
          )}
        </div>
      )}
    </>
  );
}
