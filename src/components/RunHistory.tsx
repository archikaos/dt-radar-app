import { formatDateTime } from '../lib/format.ts';
import { costText, eventLabel, groupByRequest, handoverLinks, laneLabel, outcomeLabel, outcomeTone, runTotals, usageText } from '../lib/runs.ts';
import type { IndexProduct, RunAttempt, RunEvent } from '../lib/types.ts';
import { Chip, Empty } from './ui.tsx';

function Attempt({ attempt, from }: { attempt: RunAttempt; from: RunAttempt | undefined }) {
  const steps = Object.entries(attempt.model_calls.by_step);
  return (
    <li className={`run-entry run-attempt run-tone-${outcomeTone(attempt.outcome)}`} id={`run-${attempt.id}`}>
      <div className="run-head">
        <strong>Attempt {attempt.attempt}</strong>
        <Chip tone={outcomeTone(attempt.outcome)}>{outcomeLabel(attempt.outcome)}</Chip>
        {attempt.dossier_version ? <Chip tone="muted">dossier v{attempt.dossier_version}</Chip> : null}
        {attempt.reconstructed && <Chip tone="muted">rebuilt from local records</Chip>}
        <span className="muted">{formatDateTime(attempt.started)} · {attempt.minutes} min</span>
      </div>
      {from && (
        <p className="run-link">
          Taken over from <a href={`#run-${from.id}`}>attempt {from.attempt}</a> ({outcomeLabel(from.outcome).toLowerCase()}, {laneLabel(from).split(' · ')[0]?.toLowerCase()}).
        </p>
      )}
      <p className="run-lane">{laneLabel(attempt)}</p>
      <p className="run-usage">{usageText(attempt)}</p>
      <p className="run-cost">Cost: {costText(attempt.cost)}</p>
      {(attempt.privacy_refusals.queries > 0 || attempt.privacy_refusals.prompts > 0) && (
        <p className="run-privacy muted">
          Privacy fence refused {attempt.privacy_refusals.queries} quer{attempt.privacy_refusals.queries === 1 ? 'y' : 'ies'} and {attempt.privacy_refusals.prompts} prompt{attempt.privacy_refusals.prompts === 1 ? '' : 's'}.
        </p>
      )}
      {attempt.reason && <p className="run-reason">{attempt.reason}</p>}
      {attempt.branch && <p className="run-branch muted">Branch {attempt.branch}{attempt.outcome === 'handed-over' || attempt.outcome === 'gate-failed' ? ' (removed or waiting for review)' : ''}</p>}
      {steps.length > 0 && (
        <details className="run-steps">
          <summary>Model calls by step</summary>
          <ul>{steps.map(([step, n]) => <li key={step}>{step}: {n}</li>)}</ul>
        </details>
      )}
    </li>
  );
}

function Event({ event }: { event: RunEvent }) {
  return (
    <li className="run-entry run-event">
      <div className="run-head">
        <Chip tone={event.event === 'accepted' ? 'good' : 'info'}>{eventLabel(event)}</Chip>
        {event.reconstructed && <Chip tone="muted">rebuilt from local records</Chip>}
        <span className="muted">{formatDateTime(event.at)}</span>
      </div>
      {event.note && <p className="run-reason muted">{event.note}</p>}
    </li>
  );
}

/** Every evaluation attempt of a product, with hand-overs and accepts, grouped by request. */
export function RunHistory({ product }: { product: IndexProduct }) {
  const history = product.run_history;
  if (history.length === 0) return <Empty>No evaluation run is recorded for this product yet.</Empty>;
  const totals = runTotals(history);
  const links = handoverLinks(history);
  const groups = groupByRequest(history);
  return (
    <div className="run-history">
      <p className="run-totals">
        {totals.attempts} attempt{totals.attempts === 1 ? '' : 's'}, {totals.accepted} accepted, {totals.handedOver} handed over, {totals.failed} failed or stopped; {totals.minutes} min in total.
        {totals.notionalUsd > 0 && <> Subscription runs: not billed (list-price equivalent ${totals.notionalUsd.toFixed(2)}).</>}
        {totals.billedUsd > 0 && <> API runs: ${totals.billedUsd.toFixed(2)} billed.</>}
      </p>
      {groups.map(group => (
        <section key={group.request ?? 'none'} className="run-request">
          <h3>{group.request ? `Request ${group.request}` : 'Runs without a request'}</h3>
          <ol className="run-list">
            {group.entries.map(entry => (entry.kind === 'attempt'
              ? <Attempt key={entry.id} attempt={entry} from={links.get(entry.id)} />
              : <Event key={entry.id} event={entry} />))}
          </ol>
        </section>
      ))}
    </div>
  );
}
