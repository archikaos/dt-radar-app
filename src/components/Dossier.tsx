// Renders an evaluation dossier using the form definition that arrives with the
// index. Dossier text was written from scraped web pages, so every value is
// rendered as plain text and every link is checked before it becomes clickable.

import type { ReactNode } from 'react';
import { formatDateTime, humanize } from '../lib/format.ts';
import { subtypeIndex } from '../lib/filters.ts';
import { safeHttpUrl } from '../lib/markdown.ts';
import type { Assessment, Claim, Dossier as DossierData, EvalForm, FieldValue, FormField, IndexProduct, Source, Taxonomy } from '../lib/types.ts';
import { isRecord } from '../lib/validators.ts';
import { Chip, ExternalLink, ProductLink, StateBadge } from './ui.tsx';

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
    || (isRecord(value) && Object.keys(value).length === 0);
}

export function Value({ value }: { value: unknown }): ReactNode {
  if (isEmpty(value)) return <span className="muted">No value</span>;
  if (typeof value === 'string') return safeHttpUrl(value) && !/\s/.test(value) ? <ExternalLink href={value} /> : <span className="value-text">{value}</span>;
  if (typeof value === 'number') return <span>{String(value)}</span>;
  if (typeof value === 'boolean') return <span>{value ? 'Yes' : 'No'}</span>;
  if (Array.isArray(value)) {
    return (
      <ul className="value-list">
        {value.map((item, i) => <li key={i}><Value value={item} /></li>)}
      </ul>
    );
  }
  if (isRecord(value)) {
    return (
      <dl className="value-object">
        {Object.entries(value).filter(([, inner]) => !isEmpty(inner)).map(([key, inner]) => (
          <div key={key}><dt>{humanize(key)}</dt><dd><Value value={inner} /></dd></div>
        ))}
      </dl>
    );
  }
  return <span>{String(value)}</span>;
}

function SourceChip({ claim, source }: { claim: Claim; source: Source | undefined }) {
  const title = source?.title || source?.publisher || claim.source || claim.id;
  const isNote = typeof source?.url === 'string' && source.url.startsWith('note:');
  return (
    <details className="source-chip">
      <summary>
        <span className="source-title">{title}</span>
        {source?.source_type && <span className="source-type">{humanize(source.source_type)}</span>}
      </summary>
      <div className="source-body">
        {claim.statement && <p>{claim.statement}</p>}
        {claim.quote && <blockquote>{claim.quote}</blockquote>}
        <dl className="meta">
          {source?.publisher && <div><dt>Publisher</dt><dd>{source.publisher}</dd></div>}
          {source?.source_type && <div><dt>Source type</dt><dd>{humanize(source.source_type)}</dd></div>}
          {source?.retrieved && <div><dt>Retrieved</dt><dd>{source.retrieved}</dd></div>}
          {source?.published && source.published !== 'unknown' && <div><dt>Published</dt><dd>{source.published}</dd></div>}
          {claim.state && <div><dt>Claim state</dt><dd><StateBadge state={claim.state} /></dd></div>}
          {claim.confidence && <div><dt>Confidence</dt><dd>{humanize(claim.confidence)}</dd></div>}
          {claim.verifier?.verdict && <div><dt>Verifier</dt><dd>{humanize(claim.verifier.verdict)}{claim.verifier.note ? `: ${claim.verifier.note}` : ''}</dd></div>}
        </dl>
        {source && (isNote
          ? <p className="muted">From a note: {source.url.slice(5)}</p>
          : <p><ExternalLink href={source.url}>Open source</ExternalLink> <span className="muted url">{source.url}</span></p>)}
      </div>
    </details>
  );
}

function Sources({ dossier, claimIds }: { dossier: DossierData; claimIds: unknown }) {
  const ids = Array.isArray(claimIds) ? claimIds.filter((id): id is string => typeof id === 'string') : [];
  if (ids.length === 0) return null;
  return (
    <div className="source-chips" aria-label="Sources">
      {ids.map(id => {
        const claim = dossier.claims.find(c => c.id === id);
        if (!claim) return <Chip key={id} tone="muted">{id} (claim missing)</Chip>;
        return <SourceChip key={id} claim={claim} source={dossier.sources.find(s => s.id === claim.source)} />;
      })}
    </div>
  );
}

function FactRow({ field, fact, dossier }: { field: FormField; fact: FieldValue | undefined; dossier: DossierData }) {
  const state = typeof fact?.state === 'string' ? fact.state : 'not-researched';
  const searched = Array.isArray(fact?.searched) ? fact.searched.filter(q => typeof q === 'string') : [];
  return (
    <div className="dossier-field">
      <div className="dossier-field-head">
        <h4>{field.label}</h4>
        <StateBadge state={state} />
        {fact?.as_of && <span className="as-of">as of {fact.as_of}</span>}
      </div>
      {fact && !isEmpty(fact.value) && <div className="dossier-value"><Value value={fact.value} /></div>}
      {searched.length > 0 && <p className="muted searched">Searched: {searched.join(' | ')}</p>}
      {fact && <Sources dossier={dossier} claimIds={fact.claims} />}
    </div>
  );
}

function AssessmentRow({ field, assessment, dossier }: { field: FormField; assessment: Assessment; dossier: DossierData }) {
  return (
    <div className="dossier-field assessment">
      <div className="dossier-field-head">
        <h4>{field.label}</h4>
        <span className="badge assessment-badge">Agent assessment</span>
        {assessment.assessed_on && <span className="as-of">assessed {assessment.assessed_on}</span>}
      </div>
      <div className="dossier-value"><Value value={assessment.value} /></div>
      {assessment.rationale && <p className="rationale">{assessment.rationale}</p>}
      <Sources dossier={dossier} claimIds={assessment.based_on} />
    </div>
  );
}

export interface DossierProps {
  dossier: DossierData;
  form: EvalForm | null;
  taxonomy: Taxonomy | null;
  products: IndexProduct[];
  /** Shows the "pending review" banner: the dossier is on an evaluation branch, not on main. */
  pendingReview?: boolean;
  /** Hide the read-only proposal list (the review screen renders its own with checkboxes). */
  hideProposed?: boolean;
}

export function Dossier({ dossier, form, taxonomy, products, pendingReview, hideProposed }: DossierProps) {
  const subtypes = subtypeIndex(taxonomy);
  const known = new Set<string>();
  for (const section of form?.sections ?? []) for (const field of section.fields) known.add(field.id);
  const extraFacts = Object.keys(dossier.fields).filter(id => !known.has(id));
  const extraAssessments = Object.keys(dossier.assessments).filter(id => !known.has(id));
  const proposed = dossier.proposed;
  const hasProposals = Boolean(proposed.status || proposed.primary_subtype || proposed.vendor || (proposed.related?.length ?? 0) > 0);
  const flagMeaning = new Map((form?.flag_codes ?? []).map(f => [f.code, f.meaning ?? '']));

  return (
    <article className="dossier">
      {pendingReview && (
        <div className="callout tone-warn" role="status">
          <strong>Pending review.</strong> This dossier is on an evaluation branch and is not part of the database until it is accepted.
        </div>
      )}
      <p className="dossier-meta">
        {dossier.generated_at && <>Evaluated {formatDateTime(dossier.generated_at)}</>}
        {dossier.dossier_version !== undefined && <> · dossier version {String(dossier.dossier_version)}</>}
        {dossier.form_version && <> · form {dossier.form_version}</>}
      </p>
      {dossier.summary && <p className="dossier-summary">{dossier.summary}</p>}

      {dossier.flags.length > 0 && (
        <section aria-labelledby="dossier-flags">
          <h3 id="dossier-flags">Flags</h3>
          <ul className="flag-list">
            {dossier.flags.map((flag, i) => (
              <li key={i} className={`flag severity-${typeof flag.severity === 'string' ? flag.severity.replace(/[^a-z]/g, '') : 'info'}`}>
                <div className="flag-head">
                  <span className="flag-code">{flag.code}</span>
                  <span className="badge">{humanize(String(flag.severity ?? 'info'))}</span>
                </div>
                <p>{flag.text}</p>
                {flagMeaning.get(flag.code) && <p className="muted">{flagMeaning.get(flag.code)}</p>}
                <Sources dossier={dossier} claimIds={flag.claims} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {(form?.sections ?? []).map(section => {
        const fields = section.fields.filter(field => !field.dossier_path);
        if (fields.length === 0) return null;
        return (
          <section key={section.id} className="dossier-section" aria-labelledby={`section-${section.id}`}>
            <h3 id={`section-${section.id}`}>{section.label}</h3>
            {fields.map(field => {
              const assessment = dossier.assessments[field.id];
              return assessment && isRecord(assessment)
                ? <AssessmentRow key={field.id} field={field} assessment={assessment} dossier={dossier} />
                : <FactRow key={field.id} field={field} fact={isRecord(dossier.fields[field.id]) ? dossier.fields[field.id] : undefined} dossier={dossier} />;
            })}
          </section>
        );
      })}

      {(extraFacts.length > 0 || extraAssessments.length > 0) && (
        <section className="dossier-section" aria-labelledby="section-other">
          <h3 id="section-other">{form ? 'Fields not in the form' : 'Fields'}</h3>
          {extraFacts.map(id => <FactRow key={id} field={{ id, label: id }} fact={isRecord(dossier.fields[id]) ? dossier.fields[id] : undefined} dossier={dossier} />)}
          {extraAssessments.map(id => {
            const assessment = dossier.assessments[id];
            return assessment && isRecord(assessment) ? <AssessmentRow key={id} field={{ id, label: id }} assessment={assessment} dossier={dossier} /> : null;
          })}
        </section>
      )}

      <section aria-labelledby="dossier-questions">
        <h3 id="dossier-questions">Open questions for the sales rep</h3>
        {dossier.questions.length === 0
          ? <p className="muted">None recorded.</p>
          : <ol className="question-list">{dossier.questions.map((q, i) => <li key={i}>{q.text}{q.field && <span className="muted"> ({q.field})</span>}</li>)}</ol>}
      </section>

      {!hideProposed && (
        <section aria-labelledby="dossier-proposed">
          <h3 id="dossier-proposed">Proposed changes</h3>
          {!hasProposals && <p className="muted">None.</p>}
          {hasProposals && (
            <ul className="proposal-list">
              {proposed.status && <li>Status: <strong>{humanize(proposed.status)}</strong></li>}
              {proposed.primary_subtype && <li>Subtype: <strong>{subtypes.get(proposed.primary_subtype)?.label ?? proposed.primary_subtype}</strong></li>}
              {(proposed.related ?? []).map((rel, i) => (
                <li key={i}>{humanize(rel.type)} <ProductLink id={rel.product} products={products} />{rel.note && <span className="muted"> ({rel.note})</span>}</li>
              ))}
              {proposed.vendor && <li>Vendor: <strong>{proposed.vendor.name}</strong></li>}
            </ul>
          )}
          <p className="muted">Proposals are applied only when an evaluation is accepted in the review queue.</p>
        </section>
      )}
    </article>
  );
}
