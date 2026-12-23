import { useState } from 'react';
import { config, paths } from '../config.ts';
import { describeError } from '../lib/client.ts';
import { formatDateTime, humanize } from '../lib/format.ts';
import { parseFrontMatter } from '../lib/frontmatter.ts';
import { retractUpdate } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { REASON_MAX, timelineOf, updateStateLabel, updateStateTone } from '../lib/timeline.ts';
import type { IndexCapture, IndexProduct, RadarIndex, UpdateEntry } from '../lib/types.ts';
import { useApp } from '../state/store.tsx';
import { Chip, Empty, ErrorNote, Field, Skeleton } from './ui.tsx';

type BodyState = { status: 'idle' | 'loading' | 'ready' | 'error'; text: string; error: string };

/**
 * The text of a capture, read from the capture file on the main branch the first time it is opened.
 * It is shown as plain text, exactly as it was received.
 */
export function useCaptureText(path: string): { body: BodyState; open(): void; retry(): void } {
  const { client } = useApp();
  const [body, setBody] = useState<BodyState>({ status: 'idle', text: '', error: '' });

  async function load(force: boolean) {
    if (!client || (!force && (body.status === 'ready' || body.status === 'loading'))) return;
    setBody({ status: 'loading', text: '', error: '' });
    try {
      const raw = await client.readRaw(path, config.mainBranch);
      setBody({ status: 'ready', text: parseFrontMatter(raw).body, error: '' });
    } catch (err) {
      setBody({ status: 'error', text: '', error: describeError(err) });
    }
  }

  return { body, open: () => { void load(false); }, retry: () => { void load(true); } };
}

export function CaptureText({ body, retry }: { body: BodyState; retry(): void }) {
  if (body.status === 'loading') return <Skeleton lines={3} />;
  if (body.status === 'error') return <ErrorNote message={body.error} onRetry={retry} />;
  if (body.status !== 'ready') return null;
  return body.text.trim() === '' ? <p className="muted">No text.</p> : <pre className="raw capture-text">{body.text}</pre>;
}

/** Received date, origin and sender of a capture, on one line. */
export function CaptureMeta({ capture }: { capture: IndexCapture }) {
  return (
    <span className="capture-meta">
      <span className="note-date">{formatDateTime(capture.received) || capture.date}</span>
      <Chip>{humanize(capture.origin)}</Chip>
      {capture.sender_org && <span className="muted">{capture.sender_org}</span>}
    </span>
  );
}

const EFFECT_LABEL: Record<string, string> = { changes: 'Changes', contradicts: 'Contradicts', fills: 'Adds a value' };

/** What the entry may change in the evaluation, as checked when it was filed. Nothing was edited. */
export function ImpactList({ impact }: { impact: NonNullable<UpdateEntry['impact']> }) {
  if (impact.targets.length === 0) {
    return <p className="muted impact-none">Checked against the evaluation on {impact.checked}: no change found.</p>;
  }
  return (
    <div className="callout impact">
      <p><strong>May change the evaluation</strong> <span className="muted">(checked {impact.checked}{impact.dossier_version ? `, dossier version ${impact.dossier_version}` : ''})</span></p>
      <ul>
        {impact.targets.map(t => (
          <li key={t.target}>
            <Chip tone={t.effect === 'contradicts' ? 'bad' : 'warn'}>{EFFECT_LABEL[t.effect] ?? humanize(t.effect)}</Chip>{' '}
            <strong>{t.target.startsWith('comparison:') ? `Scorecard: ${t.label}` : t.label}</strong>
            {t.note && <> {t.note}</>}
            <span className="muted"> Recorded value: {t.was}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TimelineEntry({ entry, product, capture }: { entry: UpdateEntry; product: IndexProduct; capture: IndexCapture | undefined }) {
  const app = useApp();
  const { body, open, retry } = useCaptureText(capture?.path ?? paths.capture(entry.capture));
  const [retracting, setRetracting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retract() {
    if (!app.client) return;
    if (reason.trim() === '') { setError('Give a reason for retracting the entry.'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await retractUpdate(app.client, app.writeContext, { productId: product.id, entryId: entry.id, reason, date: today() });
      app.recordWrite(result);
      app.setNotice('Entry retracted.');
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <li className="note-item timeline-entry">
      <div className="timeline-head">
        <span className="note-date">{entry.date}</span>
        <Chip>{humanize(entry.type)}</Chip>
        {entry.promised === true && <Chip tone="warn">Promised, not released</Chip>}
        <Chip tone={updateStateTone(entry.state)}>{updateStateLabel(entry.state)}</Chip>
        {entry.version && <span className="muted">Version {entry.version}</span>}
      </div>
      <p className="timeline-statement">{entry.statement}</p>
      {entry.impact && <ImpactList impact={entry.impact} />}
      <details onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open) open(); }}>
        <summary>Quote and original text</summary>
        <div className="note-body">
          <blockquote>{entry.quote}</blockquote>
          {capture
            ? <p><strong>{capture.subject}</strong> <CaptureMeta capture={capture} /></p>
            : <p className="muted">Capture {entry.capture} (not in the index)</p>}
          <CaptureText body={body} retry={retry} />
          <p className="muted">Recorded {entry.recorded}. Entry {entry.id}.</p>
        </div>
      </details>
      <div className="timeline-actions">
        {!retracting && <button type="button" className="button small" onClick={() => setRetracting(true)}>Retract</button>}
        {retracting && (
          <div>
            <Field label="Reason for retracting" hint="Required. The entry stays in the repository with this reason and is no longer shown.">
              {(fieldId, described) => <textarea id={fieldId} rows={2} maxLength={REASON_MAX} value={reason} aria-describedby={described} onChange={e => setReason(e.target.value)} />}
            </Field>
            <div className="inline-actions">
              <button type="button" className="button danger" disabled={busy} onClick={() => { void retract(); }}>{busy ? 'Saving...' : 'Retract entry'}</button>
              <button type="button" className="button" disabled={busy} onClick={() => { setRetracting(false); setReason(''); setError(null); }}>Cancel</button>
            </div>
          </div>
        )}
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
      </div>
    </li>
  );
}

/** A product's updates, newest first. Retracted entries are counted, not listed. */
export function Timeline({ product, index }: { product: IndexProduct; index: RadarIndex }) {
  const entries = timelineOf(product);
  const retracted = product.updates.length - entries.length;
  return (
    <>
      {entries.length === 0
        ? <Empty>No updates are recorded for this product.</Empty>
        : (
          <ol className="note-list timeline">
            {entries.map(entry => <TimelineEntry key={entry.id} entry={entry} product={product} capture={index.captures.find(c => c.id === entry.capture)} />)}
          </ol>
        )}
      {retracted > 0 && <p className="muted">{retracted} retracted {retracted === 1 ? 'entry is' : 'entries are'} not shown.</p>}
    </>
  );
}
