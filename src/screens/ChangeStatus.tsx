import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Field, PageHeader, StatusBadge } from '../components/ui.tsx';
import { describeError } from '../lib/client.ts';
import { STATUS_GROUPS } from '../lib/format.ts';
import { changeStatus } from '../lib/records.ts';
import { today } from '../lib/slug.ts';
import { useApp } from '../state/store.tsx';
import { NotFound } from './NotFound.tsx';

export function ChangeStatus() {
  const { id = '' } = useParams();
  const app = useApp();
  const navigate = useNavigate();
  const index = app.index;
  const product = index?.products.find(p => p.id === id);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!index) return null;
  if (!product) return <NotFound what={`No product with the id "${id}" is in the index.`} />;
  const back = `/products/${encodeURIComponent(product.id)}`;
  const statuses = index.taxonomy?.statuses ?? [];
  const groups = [...STATUS_GROUPS, ...[...new Set(statuses.map(s => s.group))].filter(g => !STATUS_GROUPS.some(k => k.id === g)).map(g => ({ id: g, label: g }))];
  const notes = product.note_ids.map(noteId => index.notes.find(n => n.id === noteId)).filter(n => n !== undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app.client || !app.writeContext || !product) { setError('The taxonomy is not loaded. Reload the index.'); return; }
    if (to === '') { setError('Choose the new status.'); return; }
    if (reason.trim() === '') { setError('Give a reason for the change.'); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await changeStatus(app.client, app.writeContext, { id: product.id, to, reason, date, ...(ref ? { ref } : {}) });
      app.recordWrite(result);
      app.setNotice('Status changed.');
      navigate(`${back}?tab=history`);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={`Change status: ${product.name}`} back={{ to: back, label: product.name }}>
        <p>Current status: <StatusBadge status={product.status} taxonomy={index.taxonomy} /></p>
      </PageHeader>
      <form className="form" onSubmit={event => { void submit(event); }} noValidate>
        <fieldset>
          <legend>New status</legend>
          {groups.map(group => {
            const inGroup = statuses.filter(s => s.group === group.id);
            if (inGroup.length === 0) return null;
            return (
              <div key={group.id} className="status-group">
                <p className="group-label">{group.label}</p>
                {inGroup.map(status => (
                  <label key={status.id} className={`radio${status.id === product.status ? ' disabled' : ''}`}>
                    <input type="radio" name="status" value={status.id} checked={to === status.id} disabled={status.id === product.status} onChange={() => setTo(status.id)} />
                    <span><strong>{status.label}</strong>{status.id === product.status ? ' (current)' : ''}{status.meaning ? <span className="muted"> - {status.meaning}</span> : null}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </fieldset>
        <Field label="Reason" hint="Required. It is stored in the status history.">
          {(fieldId, described) => <textarea id={fieldId} rows={3} value={reason} onChange={e => setReason(e.target.value)} aria-describedby={described} required />}
        </Field>
        <div className="field-row">
          <Field label="Date">{fieldId => <input id={fieldId} type="date" value={date} onChange={e => setDate(e.target.value)} required />}</Field>
          <Field label="Reference note (optional)">
            {fieldId => (
              <select id={fieldId} value={ref} onChange={e => setRef(e.target.value)}>
                <option value="">None</option>
                {notes.map(note => <option key={note.id} value={note.id}>{note.date} {note.title}</option>)}
              </select>
            )}
          </Field>
        </div>
        {error && <div className="callout tone-bad" role="alert">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Change status'}</button>
          <button type="button" className="button" onClick={() => navigate(back)}>Cancel</button>
        </div>
      </form>
    </>
  );
}
