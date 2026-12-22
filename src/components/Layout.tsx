import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { config } from '../config.ts';
import { daysUntil } from '../lib/storage.ts';
import { inboxOf } from '../lib/timeline.ts';
import { useApp } from '../state/store.tsx';
import { ErrorBoundary, ErrorNote, Skeleton } from './ui.tsx';

const NAV = [
  { to: '/products', label: 'Products' },
  { to: '/board', label: 'Board' },
  { to: '/compare', label: 'Compare' },
  { to: '/review', label: 'Review' },
  { to: '/inbox', label: 'Inbox' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  const app = useApp();
  const location = useLocation();
  const index = app.index;
  const expiresIn = daysUntil(app.connection?.expiry);
  const queued = index?.eval_requests.filter(r => r.state === 'queued').length ?? 0;
  const notFiled = index ? inboxOf(index).length : 0;
  const onNoteForm = location.pathname.startsWith('/notes/new');
  const { notice, setNotice } = app;

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);

  return (
    <div className="shell">
      <a href="#main" className="skip-link" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="topbar">
        <Link to="/products" className="brand">{config.appName}</Link>
        <nav className="topnav" aria-label="Main">
          {NAV.map(item => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? 'active' : '')}>
              {item.label}
              {item.to === '/review' && queued > 0 && <span className="count" aria-label={`${queued} queued`}>{queued}</span>}
              {item.to === '/inbox' && notFiled > 0 && <span className="count" aria-label={`${notFiled} not filed`}>{notFiled}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="topbar-actions">
          <Link to="/new" className="button">New product</Link>
          <Link to="/notes/new" className="button primary">Add note</Link>
        </div>
      </header>

      <div className="banners">
        {app.demo && <div className="banner tone-info" role="status">Demo mode: synthetic data, no network requests. Changes stay in this tab.</div>}
        {index && index.build_status !== 'ok' && (
          <div className="banner tone-warn" role="status">
            The last index build reported {index.errors.length} {index.errors.length === 1 ? 'error' : 'errors'}. Some records may be missing. <Link to="/settings">Details</Link>
          </div>
        )}
        {app.pending.length > 0 && !app.demo && (
          <div className="banner tone-info" role="status">
            Index rebuilding: {app.pending.length} {app.pending.length === 1 ? 'change is' : 'changes are'} saved and shown here; the index will include {app.pending.length === 1 ? 'it' : 'them'} shortly.
          </div>
        )}
        {expiresIn !== null && expiresIn <= 14 && (
          <div className="banner tone-warn" role="status">
            {expiresIn < 0 ? 'The token expiry date you entered has passed.' : `The token expires in ${expiresIn} ${expiresIn === 1 ? 'day' : 'days'} (by the date you entered).`} <Link to="/connect">Replace token</Link>
          </div>
        )}
      </div>

      <main id="main" tabIndex={-1}>
        <ErrorBoundary resetKey={location.key}>
          {app.loadState === 'loading' && !index && <Skeleton lines={8} />}
          {app.loadState === 'error' && !index && (
            <>
              <ErrorNote message={app.loadError ?? 'The index could not be read.'} onRetry={() => { void app.refresh(); }} />
              <p><Link to="/connect">Open the Connect screen</Link></p>
            </>
          )}
          {index && <Outlet />}
        </ErrorBoundary>
      </main>

      {app.notice && <div className="toast" role="status">{app.notice}</div>}

      {!onNoteForm && <Link to="/notes/new" className="fab" aria-label="Add note">+ Note</Link>}

      <nav className="tabbar" aria-label="Main">
        {NAV.map(item => (
          <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? 'active' : '')}>
            {item.label}
            {item.to === '/review' && queued > 0 && <span className="count">{queued}</span>}
            {item.to === '/inbox' && notFiled > 0 && <span className="count">{notFiled}</span>}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
