import type { MergePreview } from '../lib/records.ts';

/** What a merge would do: report, points to check, files written and deleted, and blocking problems. */
export function MergePreviewView({ preview }: { preview: MergePreview }) {
  const writes = preview.files.filter(f => f.content !== null).map(f => f.path);
  const deletes = preview.files.filter(f => f.content === null).map(f => f.path);
  return (
    <div className="merge-preview">
      {preview.errors.length > 0 && (
        <div className="callout tone-bad" role="alert">
          <strong>Not mergeable: the result would not pass validation</strong>
          <ul className="error-list">{preview.errors.slice(0, 20).map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      <h3>What changes</h3>
      <ul>{preview.report.map((line, i) => <li key={i}>{line}</li>)}</ul>
      {preview.review.length > 0 && (
        <div className="callout tone-warn">
          <strong>Check after the merge</strong>
          <ul>{preview.review.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </div>
      )}
      <h3>Files</h3>
      <p className="muted">{writes.length} written, {deletes.length} deleted, in one commit.</p>
      <ul className="plain-list merge-files">
        {writes.map(path => <li key={path}><span className="chip">Write</span> <span className="mono">{path}</span></li>)}
        {deletes.map(path => <li key={path}><span className="chip tone-bad">Delete</span> <span className="mono">{path}</span></li>)}
      </ul>
    </div>
  );
}
