import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink, PageHeader } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import type { RateLimit } from '../lib/client.ts';
import { formatDateTime } from '../lib/format.ts';
import { useApp } from '../state/store.tsx';

export function Settings() {
  const app = useApp();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [rate, setRate] = useState<{ data: RateLimit | null; error: string | null } | null>(null);
  const index = app.index;
  if (!index) return null;

  async function checkRate() {
    try {
      setRate({ data: (await app.client?.rateLimit()) ?? null, error: null });
    } catch (err) {
      setRate({ data: null, error: describeError(err) });
    }
  }

  async function forget() {
    await app.forget();
    navigate('/connect', { replace: true });
  }

  return (
    <>
      <PageHeader title="Settings" />

      <section aria-labelledby="connection-heading">
        <h2 id="connection-heading">Connection</h2>
        {app.demo ? <p>Demo mode: synthetic data, no repository, no token.</p> : (
          <dl className="facts">
            <div><dt>Repository</dt><dd>{app.connection ? `${app.connection.owner}/${app.connection.repo}` : 'Not connected'}</dd></div>
            <div><dt>Token</dt><dd>Stored on this device. It is not shown again.</dd></div>
            <div><dt>Token expiry (as entered)</dt><dd>{app.connection?.expiry ?? 'Not entered'}</dd></div>
          </dl>
        )}
        <p><Link className="button" to="/connect">Replace token or repository</Link></p>
        {!app.demo && (
          <p>
            <button type="button" className="button" onClick={() => { void checkRate(); }}>Check rate limit</button>{' '}
            {rate?.data && <span role="status">{rate.data.remaining} of {rate.data.limit} requests left; resets {formatDateTime(rate.data.resetAt)}.</span>}
            {rate && !rate.data && <span role="status">{rate.error ?? 'The rate limit could not be read.'}</span>}
            {' '}<ExternalLink href="https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api">About GitHub rate limits</ExternalLink>
          </p>
        )}
      </section>

      <section aria-labelledby="index-heading">
        <h2 id="index-heading">Index</h2>
        <dl className="facts">
          <div><dt>Build status</dt><dd>{index.build_status === 'ok' ? 'OK' : `Errors (${index.errors.length})`}</dd></div>
          <div><dt>Built at</dt><dd>{formatDateTime(index.built_at) || 'Unknown'}</dd></div>
          <div><dt>Built from commit</dt><dd className="mono">{index.built_from || 'Unknown'}</dd></div>
          <div><dt>Records</dt><dd>{index.products.length} products, {index.vendors.length} vendors, {index.notes.length} notes, {index.comparisons.length} comparison sets</dd></div>
          <div><dt>Form</dt><dd>{index.form ? `version ${index.form.form_version ?? 'unknown'}` : 'Not in the index'}</dd></div>
          <div><dt>Own changes waiting for the index</dt><dd>{app.pending.length}</dd></div>
        </dl>
        <p><button type="button" className="button" disabled={app.refreshing} onClick={() => { void app.refresh(); }}>{app.refreshing ? 'Reloading...' : 'Reload index'}</button></p>
        {app.pending.length > 0 && (
          <ul className="plain-list">
            {app.pending.map(write => <li key={write.commitSha}>{write.label} <span className="muted mono">{write.commitSha.slice(0, 10)}</span></li>)}
          </ul>
        )}
        {index.errors.length > 0 && (
          <>
            <h3>Build errors</h3>
            <ul className="error-list">
              {index.errors.map((issue, i) => <li key={i}><span className="mono">{issue.path}</span>: {issue.message}</li>)}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="duplicates-heading">
        <h2 id="duplicates-heading">Duplicates</h2>
        <p>Work through the merge plan: merge products that are one record, or record that they stay separate.</p>
        <p><Link className="button" to="/duplicates">Review duplicates</Link></p>
      </section>

      <section aria-labelledby="device-heading">
        <h2 id="device-heading">This device</h2>
        <p>Forgetting removes the token, the repository names, any unsent note draft and cached data from this browser. Nothing in the repository changes.</p>
        {!confirm && <button type="button" className="button danger" onClick={() => setConfirm(true)}>Forget this device</button>}
        {confirm && (
          <span className="confirm" role="group" aria-label="Confirm forgetting this device">
            Remove everything stored here?
            <button type="button" className="button danger" onClick={() => { void forget(); }}>Yes, forget</button>
            <button type="button" className="button" onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        )}
      </section>
    </>
  );
}
