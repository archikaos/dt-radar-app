// Small shared pieces. All text from the data repository is rendered as React
// text nodes (escaped); only Markdown bodies go through the sanitizer.

import { Component, useId, useMemo } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { stateLabel, stateTone, statusDef } from '../lib/format.ts';
import { renderMarkdown, safeHttpUrl } from '../lib/markdown.ts';
import type { IndexProduct, Taxonomy } from '../lib/types.ts';

export function StatusBadge({ status, taxonomy }: { status: string; taxonomy: Taxonomy | null }) {
  const def = statusDef(taxonomy, status);
  return <span className={`badge status status-${def.group}`} title={def.meaning || undefined}>{def.label}</span>;
}

export function StateBadge({ state }: { state: string }) {
  return <span className={`badge state tone-${stateTone(state)}`}>{stateLabel(state)}</span>;
}

export function Chip({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`chip${tone ? ` tone-${tone}` : ''}`}>{children}</span>;
}

/** A link that leaves the app. Renders plain text when the URL is not http(s). */
export function ExternalLink({ href, children }: { href: unknown; children?: ReactNode }) {
  const url = safeHttpUrl(href);
  const label = children ?? (typeof href === 'string' ? href : '');
  if (url === null) return <span>{label}</span>;
  return <a href={url} target="_blank" rel="noopener noreferrer" className="external">{label}</a>;
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  // The HTML comes from renderMarkdown, which sanitizes it with an allow-list.
  return <div className={`markdown${className ? ` ${className}` : ''}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton-line" style={{ width: `${90 - ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="callout tone-bad" role="alert">
      <p>{message}</p>
      {onRetry && <button type="button" className="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function PageHeader({ title, back, actions, children }: { title: ReactNode; back?: { to: string; label: string }; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      {back && <Link to={back.to} className="back-link">&larr; {back.label}</Link>}
      <div className="page-title-row">
        <h1>{title}</h1>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export interface FieldProps { label: string; hint?: string; error?: string; children: (id: string, describedBy: string | undefined) => ReactNode }

/** Label + control + hint, wired with ids for assistive technology. */
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const described = hint || error ? hintId : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, described)}
      {(hint || error) && <p id={hintId} className={error ? 'field-error' : 'field-hint'}>{error ?? hint}</p>}
    </div>
  );
}

export function ProductLink({ id, products }: { id: string; products: IndexProduct[] }) {
  const product = products.find(p => p.id === id);
  if (!product) return <span className="muted">{id} (not in the index)</span>;
  return <Link to={`/products/${encodeURIComponent(id)}`}>{product.name}</Link>;
}

interface BoundaryState { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Nothing is logged: error objects can carry record contents.
  }

  override componentDidUpdate(previous: { resetKey?: string }): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="callout tone-bad" role="alert">
        <h2>This screen could not be shown</h2>
        <p>A record has a shape the app does not expect. The data was not changed.</p>
        <p className="muted">{this.state.error.message}</p>
        <button type="button" className="button" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
