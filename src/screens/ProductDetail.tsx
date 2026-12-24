import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Dossier } from '../components/Dossier.tsx';
import { RunHistory } from '../components/RunHistory.tsx';
import { Timeline } from '../components/Timeline.tsx';
import { Chip, Empty, ErrorNote, ExternalLink, Markdown, PageHeader, ProductLink, Skeleton, StatusBadge } from '../components/ui.tsx';
import { config } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { subtypeIndex } from '../lib/filters.ts';
import { formatCost, humanize, statusDef } from '../lib/format.ts';
import { parseFrontMatter } from '../lib/frontmatter.ts';
import { pendingNoteBody } from '../lib/overlay.ts';
import { timelineOf } from '../lib/timeline.ts';
import type { IndexNote, IndexProduct, RadarIndex } from '../lib/types.ts';
import { useApp, useAsync } from '../state/store.tsx';
import { NotFound } from './NotFound.tsx';

const TABS = ['dossier', 'timeline', 'runs', 'notes', 'related', 'history', 'raw'] as const;
type Tab = typeof TABS[number];

export function NoteItem({ note, productId, index }: { note: IndexNote; productId?: string; index: RadarIndex }) {
  const { client, pending } = useApp();
  const [body, setBody] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; text: string; error: string }>({ status: 'idle', text: '', error: '' });
  const relevance = note.products.find(p => p.id === productId)?.relevance;

  async function open() {
    if (body.status === 'ready' || body.status === 'loading' || !client) return;
    const own = pendingNoteBody(pending, note.id);
    if (own !== null) { setBody({ status: 'ready', text: own, error: '' }); return; }
    setBody({ status: 'loading', text: '', error: '' });
    try {
      const raw = await client.readRaw(note.path, config.mainBranch);
      setBody({ status: 'ready', text: parseFrontMatter(raw).body, error: '' });
    } catch (err) {
      setBody({ status: 'error', text: '', error: describeError(err) });
    }
  }

  return (
    <li className="note-item">
      <details onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open) void open(); }}>
        <summary>
          <span className="note-date">{note.date}</span>
          <span className="note-title">{note.title}</span>
          <Chip>{humanize(note.kind)}</Chip>
          {relevance === 'mentioned' && <Chip tone="muted">Mentioned</Chip>}
        </summary>
        <div className="note-body">
          {note.attendees.length > 0 && <p><strong>Attendees:</strong> {note.attendees.join('; ')}</p>}
          {note.products.length > 1 && (
            <p><strong>Products:</strong> {note.products.map((p, i) => <span key={p.id}>{i > 0 && ', '}<ProductLink id={p.id} products={index.products} /></span>)}</p>
          )}
          {note.trial && (
            <p>
              <strong>Trial:</strong> {note.trial.start}{note.trial.end ? ` to ${note.trial.end}` : ''}
              {note.trial.version_tested ? `, version ${note.trial.version_tested}` : ''}
              {note.trial.host_environment ? `, ${note.trial.host_environment}` : ''}
              {note.trial.outcome ? `. Outcome: ${note.trial.outcome}` : ''}
            </p>
          )}
          {note.quoted_price && <p><strong>Quoted price:</strong> {note.quoted_price}</p>}
          {(note.findings?.length ?? 0) > 0 && (<><h4>Findings</h4><ul>{note.findings?.map((f, i) => <li key={i}>{f}</li>)}</ul></>)}
          {(note.follow_ups?.length ?? 0) > 0 && (
            <><h4>Follow-ups</h4><ul className="follow-ups">{note.follow_ups?.map((f, i) => <li key={i} className={f.done ? 'done' : ''}>{f.done ? '[done] ' : '[open] '}{f.text}</li>)}</ul></>
          )}
          {body.status === 'loading' && <Skeleton lines={3} />}
          {body.status === 'error' && <ErrorNote message={body.error} onRetry={() => { setBody({ status: 'idle', text: '', error: '' }); void open(); }} />}
          {body.status === 'ready' && (body.text.trim() === '' ? <p className="muted">No body text.</p> : <Markdown source={body.text} />)}
        </div>
      </details>
    </li>
  );
}

function DossierTab({ product, index }: { product: IndexProduct; index: RadarIndex }) {
  const { getDossier } = useApp();
  const result = useAsync(() => (product.dossier ? getDossier(product.id) : Promise.resolve(null)), [product.id, product.dossier?.generated_at, index.built_from]);
  if (!product.dossier) {
    return (
      <Empty>
        {product.eval === 'queued'
          ? 'An evaluation is queued for this product. The dossier appears here after the result is accepted in the review queue.'
          : 'This product has not been evaluated.'}
      </Empty>
    );
  }
  if (result.status === 'loading') return <Skeleton lines={8} />;
  if (result.status === 'error') return <ErrorNote message={result.error ?? ''} onRetry={result.reload} />;
  if (!result.data) return <Empty>The index lists a dossier, but its file was not found on the index branch. It may still be building.</Empty>;
  return <Dossier dossier={result.data} form={index.form} taxonomy={index.taxonomy} products={index.products} />;
}

function RelatedTab({ product, index }: { product: IndexProduct; index: RadarIndex }) {
  const sameSubtype = index.products.filter(p => p.id !== product.id && p.primary_subtype === product.primary_subtype && product.primary_subtype !== config.stub.subtype);
  const sets = index.comparisons.filter(c => c.products.includes(product.id));
  return (
    <div className="related">
      <h3>Relations from this product</h3>
      {product.relations.length === 0 ? <p className="muted">None.</p> : (
        <ul>{product.relations.map((r, i) => <li key={i}>{humanize(r.type)} <ProductLink id={r.product} products={index.products} />{r.note && <span className="muted"> ({r.note})</span>}</li>)}</ul>
      )}
      <h3>Relations to this product</h3>
      {product.relations_in.length === 0 ? <p className="muted">None.</p> : (
        <ul>{product.relations_in.map((r, i) => <li key={i}><ProductLink id={r.product} products={index.products} /> {humanize(r.type).toLowerCase()} this product{r.note && <span className="muted"> ({r.note})</span>}</li>)}</ul>
      )}
      <h3>Same subtype</h3>
      {sameSubtype.length === 0 ? <p className="muted">None.</p> : (
        <>
          <ul>{sameSubtype.map(p => <li key={p.id}><ProductLink id={p.id} products={index.products} /> <StatusBadge status={p.status} taxonomy={index.taxonomy} /></li>)}</ul>
          <p><Link className="button small" to={`/compare?subtype=${encodeURIComponent(product.primary_subtype)}&p=${[product.id, ...sameSubtype.map(p => p.id)].map(encodeURIComponent).join(',')}`}>Compare these</Link></p>
        </>
      )}
      {sets.length > 0 && (
        <>
          <h3>Comparison sets</h3>
          <ul>{sets.map(set => <li key={set.id}><Link to={`/compare?set=${encodeURIComponent(set.id)}`}>{set.title}</Link></li>)}</ul>
        </>
      )}
    </div>
  );
}

function HistoryTab({ product, index }: { product: IndexProduct; index: RadarIndex }) {
  const label = (id: string | null) => (id === null ? 'none' : statusDef(index.taxonomy, id).label);
  return (
    <ol className="history" reversed>
      {[...product.status_history].reverse().map((entry, i) => (
        <li key={i}>
          <span className="note-date">{entry.date}</span>
          <span>{label(entry.from)} &rarr; <strong>{label(entry.to)}</strong></span>
          <p>{entry.reason}</p>
          {entry.ref && <p className="muted">Reference: {index.notes.some(n => n.id === entry.ref) ? entry.ref : <ExternalLink href={entry.ref}>{entry.ref}</ExternalLink>}</p>}
        </li>
      ))}
    </ol>
  );
}

function RawTab({ product }: { product: IndexProduct }) {
  const rest = {
    id: product.id, kind: product.kind, origin: product.origin, offices: product.offices, modalities: product.modalities,
    internal_owner: product.internal_owner, created: product.created, created_by: product.created_by, needs_review: product.needs_review,
  };
  return (
    <div>
      <h3>Legacy fields</h3>
      {product.legacy && Object.keys(product.legacy).length > 0
        ? <pre className="raw">{JSON.stringify(product.legacy, null, 2)}</pre>
        : <p className="muted">No legacy fields.</p>}
      <h3>Other record fields</h3>
      <pre className="raw">{JSON.stringify(rest, null, 2)}</pre>
    </div>
  );
}

export function ProductDetail() {
  const { id = '' } = useParams();
  const { index } = useApp();
  const [params, setParams] = useSearchParams();
  const product = index?.products.find(p => p.id === id);
  if (!index) return null;
  if (!product) return <NotFound what={`No product with the id "${id}" is in the index.`} />;

  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'dossier';
  const subtypes = subtypeIndex(index.taxonomy);
  const subtype = subtypes.get(product.primary_subtype);
  const notes = product.note_ids.map(noteId => index.notes.find(n => n.id === noteId)).filter((n): n is IndexNote => Boolean(n));
  const base = `/products/${encodeURIComponent(product.id)}`;
  const sets = index.comparisons.filter(c => c.products.includes(product.id));
  const tabLabels: Record<Tab, string> = {
    dossier: 'Dossier', timeline: `Timeline (${timelineOf(product).length})`, runs: `Runs (${product.run_history.filter(e => e.kind === 'attempt').length})`, notes: `Notes (${notes.length})`, related: 'Related', history: `History (${product.status_history.length})`, raw: 'Raw',
  };

  return (
    <>
      <PageHeader
        title={product.name}
        back={{ to: '/products', label: 'Products' }}
        actions={(
          <>
            <Link className="button" to={`${base}/status`}>Change status</Link>
            <Link className="button" to={`${base}/edit`}>Edit</Link>
            <Link className="button" to={`${base}/merge`}>Merge into&hellip;</Link>
            <Link className="button" to={`/notes/new?product=${encodeURIComponent(product.id)}`}>Add note</Link>
          </>
        )}
      >
        <p className="breadcrumb">
          {subtype ? <><Link to={`/products?type=${encodeURIComponent(subtype.typeId)}`}>{subtype.typeLabel}</Link> / <Link to={`/products?type=${encodeURIComponent(subtype.typeId)}&subtype=${encodeURIComponent(subtype.id)}`}>{subtype.label}</Link></> : product.primary_subtype}
          {product.secondary_subtypes.map(s => <span key={s} className="muted"> · also {subtypes.get(s)?.label ?? s}</span>)}
        </p>
        {product.summary && <p className="product-summary">{product.summary}</p>}
        <div className="detail-head">
          <StatusBadge status={product.status} taxonomy={index.taxonomy} />
          <span>{product.vendor_name ?? product.vendor}</span>
          {product.website && <ExternalLink href={product.website}>Website</ExternalLink>}
          {product.eval === 'queued' && <Chip tone="info">Evaluation queued</Chip>}
        </div>
        <dl className="facts">
          <div><dt>Host platforms</dt><dd>{product.host_platforms.length > 0 ? product.host_platforms.map(humanize).join(', ') : <span className="muted">Not recorded</span>}</dd></div>
          {product.host_versions.length > 0 && <div><dt>Host versions</dt><dd>{product.host_versions.join(', ')}</dd></div>}
          <div><dt>Licence</dt><dd>{humanize(product.license_model)}</dd></div>
          <div><dt>Cost</dt><dd>{product.cost ? <>{formatCost(product.cost)} <span className="muted">as of {product.cost.as_of}{product.cost.note ? `, ${product.cost.note}` : ''}</span></> : <span className="muted">Not recorded</span>}</dd></div>
          {product.aliases.length > 0 && <div><dt>Aliases</dt><dd>{product.aliases.join(', ')}</dd></div>}
          {product.previous_names.length > 0 && <div><dt>Previous names</dt><dd>{product.previous_names.join(', ')}</dd></div>}
          {product.tags.length > 0 && <div><dt>Tags</dt><dd>{product.tags.join(', ')}</dd></div>}
          <div><dt>Studios</dt><dd>{(product.studios?.length ?? 0) > 0 ? product.studios?.map(humanize).join(', ') : <span className="muted">Not recorded</span>}</dd></div>
          <div><dt>Adoption scope</dt><dd>{product.adoption_scope ? humanize(product.adoption_scope) : <span className="muted">Not recorded</span>}</dd></div>
          <div><dt>Evaluated via</dt><dd>{product.evaluated_via.length > 0 ? product.evaluated_via.map(humanize).join(', ') : <span className="muted">No evaluation notes</span>}</dd></div>
          {sets.length > 0 && (
            <div><dt>Comparison sets</dt><dd>{sets.map((set, i) => <span key={set.id}>{i > 0 && ', '}<Link to={`/compare?set=${encodeURIComponent(set.id)}`}>{set.title}</Link></span>)}</dd></div>
          )}
        </dl>
        {(product.needs_review?.length ?? 0) > 0 && (
          <div className="callout tone-warn">
            <strong>Needs review</strong>
            <ul>{product.needs_review?.map((point, i) => <li key={i}>{point}</li>)}</ul>
          </div>
        )}
      </PageHeader>

      <div className="tabs" role="tablist" aria-label="Product sections">
        {TABS.map(t => (
          <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="tabpanel" className={tab === t ? 'active' : ''}
            onClick={() => setParams(t === 'dossier' ? {} : { tab: t }, { replace: true })}>{tabLabels[t]}</button>
        ))}
      </div>
      <div role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`} className="tabpanel">
        {tab === 'dossier' && <DossierTab product={product} index={index} />}
        {tab === 'timeline' && <Timeline product={product} index={index} />}
        {tab === 'runs' && <RunHistory product={product} />}
        {tab === 'notes' && (notes.length === 0
          ? <Empty>No notes are linked to this product.</Empty>
          : <ul className="note-list">{notes.map(note => <NoteItem key={note.id} note={note} productId={product.id} index={index} />)}</ul>)}
        {tab === 'related' && <RelatedTab product={product} index={index} />}
        {tab === 'history' && <HistoryTab product={product} index={index} />}
        {tab === 'raw' && <RawTab product={product} />}
      </div>
    </>
  );
}
