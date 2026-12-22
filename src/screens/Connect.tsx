import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { config } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { Field } from '../components/ui.tsx';
import { isDate } from '../lib/validators.ts';
import { useApp } from '../state/store.tsx';

const NAME = /^[A-Za-z0-9._-]+$/;

export function Connect() {
  const app = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/products';

  const [owner, setOwner] = useState(app.connection?.owner ?? '');
  const [repo, setRepo] = useState(app.connection?.repo ?? '');
  const [token, setToken] = useState('');
  const [expiry, setExpiry] = useState(app.connection?.expiry ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = {
      owner: (owner.trim() || config.defaultOwner),
      repo: (repo.trim() || config.defaultRepo),
      token: token.trim(),
      ...(expiry ? { expiry } : {}),
    };
    if (!NAME.test(next.owner) || !NAME.test(next.repo)) { setError('Owner and repository may contain letters, digits, dots, hyphens and underscores only.'); return; }
    if (next.token === '') { setError('Paste a token.'); return; }
    if (/\s/.test(next.token)) { setError('The token must not contain spaces or line breaks.'); return; }
    if (expiry && !isDate(expiry)) { setError('The expiry date is not a valid date.'); return; }
    setBusy(true);
    setError(null);
    try {
      await app.connect(next);
      setToken('');
      navigate(from, { replace: true });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="connect" id="main">
      <h1>{config.appName}</h1>
      <p>
        This app holds no data. It reads and writes one private GitHub repository from this browser, using a
        token you paste here. The token is stored on this device only and is sent to api.github.com and nowhere else.
      </p>

      {app.demo && (
        <div className="callout tone-info">
          Demo mode is on: the app shows synthetic data and needs no token. <Link to="/products">Open the demo</Link>
        </div>
      )}
      {app.connection && !app.demo && (
        <div className="callout tone-info">
          Connected to {app.connection.owner}/{app.connection.repo}. Submit the form to replace the token. <Link to="/products">Back to products</Link>
        </div>
      )}

      <form onSubmit={event => { void submit(event); }} noValidate>
        <div className="field-row">
          <Field label="Repository owner">
            {id => <input id={id} value={owner} onChange={e => setOwner(e.target.value)} placeholder={config.defaultOwner} autoCapitalize="none" autoCorrect="off" spellCheck={false} />}
          </Field>
          <Field label="Repository">
            {id => <input id={id} value={repo} onChange={e => setRepo(e.target.value)} placeholder={config.defaultRepo} autoCapitalize="none" autoCorrect="off" spellCheck={false} />}
          </Field>
        </div>
        <Field label="Fine-grained personal access token" hint="Needs Contents: Read and write on that one repository. Nothing else.">
          {(id, described) => (
            <input id={id} type="password" value={token} onChange={e => setToken(e.target.value)} aria-describedby={described}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          )}
        </Field>
        <Field label="Token expiry date (optional)" hint="GitHub does not let a browser read the expiry, so enter the date you chose. The app reminds you 14 days before.">
          {(id, described) => <input id={id} type="date" value={expiry} onChange={e => setExpiry(e.target.value)} aria-describedby={described} />}
        </Field>
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Testing connection...' : 'Test connection and save'}</button>
      </form>

      <details className="help">
        <summary>How to create the token</summary>
        <ol>
          <li>On github.com open Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token.</li>
          <li>Resource owner: the account that owns the data repository.</li>
          <li>Repository access: Only select repositories, then choose the data repository and no other.</li>
          <li>Permissions, Repository permissions: Contents, Read and write. Leave everything else at No access (Metadata is added automatically).</li>
          <li>Choose an expiry, generate the token and paste it above.</li>
        </ol>
      </details>
    </main>
  );
}
