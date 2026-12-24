import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { demoIndex, demoRunHistory } from '../fixtures/demo.ts';
import { App } from '../src/App.tsx';
import { DemoClient } from '../src/lib/demo.ts';
import { normalizeIndex } from '../src/lib/load.ts';
import { toProductRecord } from '../src/lib/records.ts';
import { costText, groupByRequest, handoverLinks, outcomeLabel, runTotals, usageText } from '../src/lib/runs.ts';
import type { RunAttempt } from '../src/lib/types.ts';
import { isRunLogEntry } from '../src/lib/validators.ts';
import { AppProvider } from '../src/state/store.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const acme = demoRunHistory['acme-sheets'] ?? [];
const globex = demoRunHistory['globex-grid'] ?? [];

describe('run history data', () => {
  it('accepts the records the index writes and leaves out malformed ones', () => {
    for (const entry of [...acme, ...globex]) expect(isRunLogEntry(entry)).toBe(true);
    const good = acme[0] as RunAttempt;
    expect(isRunLogEntry({ ...good, outcome: 'exploded' })).toBe(false);
    expect(isRunLogEntry({ ...good, usage: { searches: -1 } })).toBe(false);
    expect(isRunLogEntry({ ...good, cost: { billing: 'free' } })).toBe(false);
    expect(isRunLogEntry({ kind: 'event', id: 'x', event: 'accepted', at: '2026-01-01T00:00:00Z', by: 'robot' })).toBe(false);
    expect(isRunLogEntry('attempt')).toBe(false);
  });

  it('keeps run_history when loading the index, and defaults to none in an older index', () => {
    const raw = JSON.parse(JSON.stringify(demoIndex)) as { products: Record<string, unknown>[] };
    const old = raw.products.find(p => p.id === 'globex-grid') as Record<string, unknown>;
    delete old.run_history;
    const sheets = raw.products.find(p => p.id === 'acme-sheets') as { run_history: unknown[] };
    sheets.run_history = [...sheets.run_history, { kind: 'attempt', id: 'broken' }];
    const index = normalizeIndex(raw);
    expect(index.products.find(p => p.id === 'acme-sheets')?.run_history).toHaveLength(acme.length);
    expect(index.products.find(p => p.id === 'globex-grid')?.run_history).toEqual([]);
  });

  it('is not written back into a product record', () => {
    const product = demoIndex.products.find(p => p.id === 'acme-sheets');
    expect(product?.run_history.length).toBeGreaterThan(0);
    expect('run_history' in (toProductRecord(product as never) as object)).toBe(false);
  });

  it('totals, groups by request and links a hand-over to the attempt that took it over', () => {
    expect(runTotals(acme)).toMatchObject({ attempts: 3, accepted: 2, handedOver: 1, failed: 0, minutes: 136, notionalUsd: 3.1, billedUsd: 0 });
    expect(runTotals(globex)).toMatchObject({ attempts: 3, failed: 3, billedUsd: 1.2 });
    expect(groupByRequest(acme).map(g => [g.request, g.entries.length])).toEqual([['acme-sheets-20260115T090000Z', 2], ['acme-sheets-20260301T120000Z', 2]]);
    const links = handoverLinks(acme);
    expect(links.get('acme-sheets-20260301T120000Z@20260301T125500Z')?.attempt).toBe(1);
    expect(links.size).toBe(1);
    // A hand-over by a person (queue --advance) links the attempt before it too.
    const waited: RunAttempt = { ...(acme[2] as RunAttempt), id: 'r@1', request_id: 'r', outcome: 'gate-failed' };
    const taken: RunAttempt = { ...(acme[3] as RunAttempt), id: 'r@2', request_id: 'r' };
    const viaPerson = handoverLinks([waited, { kind: 'event', id: 'e', event: 'handed-over', at: '2026-03-01T12:50:00Z', request_id: 'r', by: 'person', to: 'advanced' }, taken]);
    expect(viaPerson.get('r@2')?.id).toBe('r@1');
  });

  it('says what a run cost and used', () => {
    expect(costText({ billing: 'subscription', notional_usd: 3.1 })).toBe('subscription, not billed (list-price equivalent $3.10)');
    expect(costText({ billing: 'api', usd: 1.2 })).toBe('$1.20 billed');
    expect(costText({ billing: 'local' })).toBe('local model, no charge');
    expect(usageText(acme[3] as RunAttempt)).toBe('44 of 60 searches · 81 of 100 fetches · 2 registry lookups · 36 model calls (1 failed) · 690,000 tokens in, 61,000 out');
    expect(outcomeLabel('handed-over')).toBe('Handed to the advanced model');
  });
});

describe('Runs tab', () => {
  function renderApp(route: string) {
    return render(
      <AppProvider client={new DemoClient()}>
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      </AppProvider>,
    );
  }

  it('shows attempts, the hand-over, the accept and the cost of each run', async () => {
    renderApp('/products/acme-sheets?tab=runs');
    expect(await screen.findByRole('tab', { name: 'Runs (3)' })).toBeTruthy();
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText(/3 attempts, 2 accepted, 1 handed over/)).toBeTruthy();
    expect(within(panel).getByText('Handed to the advanced model')).toBeTruthy();
    expect(within(panel).getByText(/Taken over from/)).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'attempt 1' }).getAttribute('href')).toBe('#run-acme-sheets-20260301T120000Z@20260301T120100Z');
    expect(within(panel).getByText('Accepted by a person (dossier v1)')).toBeTruthy();
    expect(within(panel).getByText('Cost: subscription, not billed (list-price equivalent $3.10)')).toBeTruthy();
    expect(within(panel).getByText(/quality gate not passed: 11 of 31/)).toBeTruthy();
    expect(within(panel).getByText('Advanced lane · Claude Code (subscription) · claude-model-b')).toBeTruthy();
  });

  it('shows failed attempts of a product, a retry and a billed API run', async () => {
    renderApp('/products/globex-grid?tab=runs');
    const panel = await screen.findByRole('tabpanel');
    expect(await within(panel).findByText('Interrupted')).toBeTruthy();
    expect(within(panel).getByText('No evidence found')).toBeTruthy();
    expect(within(panel).getByText('Retry requested by a person')).toBeTruthy();
    expect(within(panel).getByText('Cost: $1.20 billed')).toBeTruthy();
  });

  it('says so when nothing ran', async () => {
    renderApp('/products/globex-render?tab=runs');
    expect(await screen.findByText('No evaluation run is recorded for this product yet.')).toBeTruthy();
  });
});
