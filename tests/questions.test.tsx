// The Review queue's questions: runs that stopped with a question, answered with a new request.
// Synthetic names only (fixtures/demo.ts).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { demoIndex, demoOpenQuestions, demoTaxonomy } from '../fixtures/demo.ts';
import { App } from '../src/App.tsx';
import { config, paths } from '../src/config.ts';
import { DemoClient } from '../src/lib/demo.ts';
import { normalizeIndex } from '../src/lib/load.ts';
import { answerQuestion, buildAnswerRequest } from '../src/lib/records.ts';
import type { WriteContext } from '../src/lib/records.ts';
import { validateEvalRequest } from '../src/lib/validators.ts';
import { unansweredQuestions } from '../src/screens/Review.tsx';
import { AppProvider } from '../src/state/store.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

function renderApp(route: string, client: DemoClient = new RecordingClient()) {
  render(
    <AppProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </AppProvider>,
  );
  return client;
}

const context: WriteContext = {
  taxonomy: demoTaxonomy,
  productIds: new Set(demoIndex.products.map(p => p.id)),
  vendorIds: new Set(demoIndex.vendors.map(v => v.id)),
};
const [duplicate, noPage] = demoOpenQuestions as [typeof demoOpenQuestions[number], typeof demoOpenQuestions[number]];
const when = new Date('2026-05-04T09:30:00Z');

async function requestsOn(client: DemoClient): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const id of ['acme-sheets-connector-20260504T093000Z', 'initech-tabulate-20260504T093000Z']) {
    const file = await client.readFile(paths.evalRequest(id), config.mainBranch);
    if (file) out.push(JSON.parse(file.text) as Record<string, unknown>);
  }
  return out;
}

describe('answer requests', () => {
  it('names the asked request and carries one answer, and passes the request check', () => {
    const separate = buildAnswerRequest(duplicate, 'Acme Sheets Connector', { kind: 'not-duplicate', products: ['acme-sheets', 'acme-sheets'] }, when);
    expect(separate).toEqual({
      id: 'acme-sheets-connector-20260504T093000Z', product: 'acme-sheets-connector', name: 'Acme Sheets Connector',
      requested_at: '2026-05-04T09:30:00Z', requested_by: 'human', answers: duplicate.request_id, not_duplicate_of: ['acme-sheets'],
    });
    expect(validateEvalRequest(separate)).toEqual([]);
    const page = buildAnswerRequest(noPage, 'Initech Tabulate', { kind: 'url', url: ' https://initech.example/tabulate/ ' }, when);
    expect(page.url).toBe('https://initech.example/tabulate/');
    expect(validateEvalRequest(page)).toEqual([]);
    const again = buildAnswerRequest(noPage, 'Initech Tabulate', { kind: 'run-again' }, when);
    expect(again.url).toBeUndefined();
    expect(validateEvalRequest({ ...again, answers: 'not a request id' })).toContain('answers: must be a request id');
    expect(validateEvalRequest({ ...separate, not_duplicate_of: ['acme-sheets-connector'] })).toContain('not_duplicate_of: must not list the product itself');
  });

  it('refuses a start page that is not https, and writes one request file', async () => {
    const client = new DemoClient();
    await expect(answerQuestion(client, context, noPage, 'Initech Tabulate', { kind: 'url', url: 'http://initech.example/' }, when)).rejects.toThrow(/https/);
    const result = await answerQuestion(client, context, noPage, 'Initech Tabulate', { kind: 'url', url: 'https://initech.example/tabulate/' }, when);
    expect(result.evalRequests.map(r => r.answers)).toEqual([noPage.request_id]);
    expect(await requestsOn(client)).toEqual([expect.objectContaining({ answers: noPage.request_id, url: 'https://initech.example/tabulate/' })]);
  });
});

describe('open questions in the index', () => {
  it('keeps well-formed questions and drops odd ones and unsafe candidates', () => {
    const raw = JSON.parse(JSON.stringify({ ...demoIndex, open_questions: [
      ...demoOpenQuestions,
      { ...noPage, request_id: 'not-an-id' },
      { ...noPage, kind: 'weird' },
      { ...noPage, product: 'initech-lumen', request_id: 'initech-lumen-20260503T081000Z', candidates: [{ url: 'javascript:alert(1)' }, { id: 'Bad Id' }, { url: 'https://initech.example/lumen' }] },
    ] })) as unknown;
    const index = normalizeIndex(raw);
    expect(index.open_questions.map(q => q.product)).toEqual(['acme-sheets-connector', 'initech-tabulate', 'initech-lumen']);
    expect(index.open_questions[2]?.candidates).toEqual([{ url: 'https://initech.example/lumen' }]);
    const { open_questions: _q, ...older } = demoIndex;
    expect(normalizeIndex(JSON.parse(JSON.stringify(older))).open_questions).toEqual([]);
  });

  it('hides a question once a request answers it', () => {
    expect(unansweredQuestions(demoIndex).map(q => q.product)).toEqual(['acme-sheets-connector', 'initech-tabulate']);
    const answered = { ...demoIndex, eval_requests: [...demoIndex.eval_requests, { ...buildAnswerRequest(duplicate, 'x', { kind: 'run-again' }, when), path: 'p', state: 'queued' }] };
    expect(unansweredQuestions(answered).map(q => q.product)).toEqual(['initech-tabulate']);
  });
});

describe('Review queue', () => {
  it('shows the questions above the evaluation branches', async () => {
    renderApp('/review');
    const questions = await screen.findByRole('heading', { name: 'Questions (2)' });
    const branches = screen.getByRole('heading', { name: 'Evaluation branches' });
    expect(questions.compareDocumentPosition(branches) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Possible duplicate')).toBeTruthy();
    expect(screen.getByText('No product page')).toBeTruthy();
  });

  it('answers a possible duplicate: merge link with the kept product, or "Separate product"', async () => {
    const client = renderApp('/review');
    const card = (await screen.findByText('Possible duplicate')).closest('li') as HTMLElement;
    const merge = within(card).getByRole('link', { name: /Same product as Acme Sheets/ });
    expect(merge.getAttribute('href')).toBe('/products/acme-sheets-connector/merge?keep=acme-sheets');
    fireEvent.click(within(card).getByRole('button', { name: 'Separate product' }));
    expect(await within(card).findByText('Answered; the evaluation queue picks it up on its next run.')).toBeTruthy();
    const written = (await requestsOnAny(client, 'acme-sheets-connector'))[0];
    expect(written).toMatchObject({ answers: duplicate.request_id, not_duplicate_of: ['acme-sheets'], requested_by: 'human' });
    // The other question still waits.
    expect(screen.getByRole('heading', { name: 'Questions (1)' })).toBeTruthy();
  });

  it('answers a missing product page with a page found, or another https page', async () => {
    const client = renderApp('/review');
    const card = (await screen.findByText('No product page')).closest('li') as HTMLElement;
    const start = within(card).getByRole('button', { name: 'Start from this page' }) as HTMLButtonElement;
    // The first page found is chosen; a page that is not https cannot be sent.
    expect((within(card).getByLabelText('Start from this page') as HTMLInputElement).value).toBe('https://initech.example/');
    fireEvent.change(within(card).getByLabelText('Start from this page'), { target: { value: 'http://initech.example/tabulate/' } });
    expect(start.disabled).toBe(true);
    fireEvent.change(within(card).getByLabelText('Start from this page'), { target: { value: 'https://initech.example/tabulate/' } });
    expect(start.disabled).toBe(false);
    expect(within(card).queryByRole('button', { name: 'Run again' })).toBeNull();
    fireEvent.click(start);
    expect(await within(card).findByText('Answered; the evaluation queue picks it up on its next run.')).toBeTruthy();
    await waitFor(async () => expect((await requestsOnAny(client, 'initech-tabulate'))[0]).toMatchObject({ url: 'https://initech.example/tabulate/', answers: noPage.request_id }));
  });

  it('puts Accept and Reject above the dossier on a review page', async () => {
    renderApp(`/review/branch?ref=${encodeURIComponent('eval/acme-pixel-queue-2026-05-03')}`);
    const proposals = await screen.findByRole('heading', { name: 'Proposed changes to the product record' });
    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept.compareDocumentPosition(proposals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByRole('button', { name: 'Yes, delete it' })).toBeTruthy();
  });

  it('opens the merge screen with the suggested product to keep', async () => {
    renderApp('/products/acme-sheets-connector/merge?keep=acme-sheets');
    expect(await screen.findByRole('heading', { level: 1, name: 'Merge Acme Sheets Connector into another product' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Preview merge' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/** A demo repository that keeps what each commit wrote. */
class RecordingClient extends DemoClient {
  readonly written: { path: string; content: string }[] = [];
  override async commitFiles(input: Parameters<DemoClient['commitFiles']>[0]): ReturnType<DemoClient['commitFiles']> {
    for (const f of input.files) this.written.push({ path: f.path, content: String((f as { content?: unknown }).content ?? '') });
    return super.commitFiles(input);
  }
}

/** Answer requests the app wrote for a product. */
async function requestsOnAny(client: DemoClient, product: string): Promise<Record<string, unknown>[]> {
  const written = (client as RecordingClient).written ?? [];
  return written
    .filter(f => f.path.startsWith(`data/eval-requests/${product}-`))
    .map(f => JSON.parse(f.content) as Record<string, unknown>)
    .filter(j => j.answers);
}
