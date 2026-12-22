import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { demoDossiers, demoIndex } from '../fixtures/demo.ts';
import { App } from '../src/App.tsx';
import { Dossier } from '../src/components/Dossier.tsx';
import { DemoClient } from '../src/lib/demo.ts';
import type { Dossier as DossierData } from '../src/lib/types.ts';
import { AppProvider } from '../src/state/store.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

function renderApp(route: string, client: DemoClient | null = new DemoClient()) {
  return render(
    <AppProvider {...(client ? { client } : {})}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </AppProvider>,
  );
}

describe('app with the synthetic index', () => {
  it('sends an unconnected visitor to the Connect screen', async () => {
    renderApp('/products', null);
    expect(await screen.findByLabelText('Fine-grained personal access token')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Test connection and save' })).toBeTruthy();
    expect((screen.getByLabelText('Fine-grained personal access token') as HTMLInputElement).type).toBe('password');
  });

  it('lists products and filters them from the URL', async () => {
    renderApp('/products?type=rendering');
    expect(await screen.findByText('2 of 7 products')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Globex Render' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Acme Sheets' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'lumen' } });
    expect(await screen.findByText('1 of 7 products')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Initech Lumen' })).toBeTruthy();
  });

  it('shows a product with its dossier, state badges and labelled assessments', async () => {
    renderApp('/products/acme-sheets');
    expect(await screen.findByRole('heading', { level: 1, name: 'Acme Sheets' })).toBeTruthy();
    expect(screen.getByText('USD 120 seat year')).toBeTruthy();
    expect(await screen.findByText('Agent assessment')).toBeTruthy();
    expect(screen.getAllByText('Vendor claim, unverified').length).toBeGreaterThan(0);
    expect(screen.getByText('Not published')).toBeTruthy();
    expect(screen.getByText('Observed in trial')).toBeTruthy();
    // A form field the dossier does not mention is shown as not researched.
    const trial = screen.getByRole('heading', { level: 4, name: 'Trial offered' }).closest('.dossier-field') as HTMLElement;
    expect(within(trial).getByText('Not researched')).toBeTruthy();
    expect(screen.getByText('What is the price per seat for 10 seats?')).toBeTruthy();
    const source = screen.getAllByRole('link', { name: 'Open source' })[0] as HTMLAnchorElement;
    expect(source.getAttribute('rel')).toBe('noopener noreferrer');
    expect(source.getAttribute('target')).toBe('_blank');
  });

  it('opens a note and renders its body through the sanitizer', async () => {
    const { container } = renderApp('/products/acme-sheets?tab=notes');
    const title = await screen.findByText('Acme Sheets demo');
    const details = title.closest('details') as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(await screen.findByText('The rep showed row import and export. Synthetic note.')).toBeTruthy();
    expect(screen.getByText(/<b>raw html is shown as text<\/b>/)).toBeTruthy();
    expect(container.querySelector('.markdown b')).toBeNull();
  });

  it('changes a status and shows it before the index is rebuilt', async () => {
    renderApp('/products/globex-grid/status');
    expect(await screen.findByRole('heading', { level: 1, name: 'Change status: Globex Grid' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Choose the new status');
    fireEvent.click(screen.getByRole('radio', { name: /Approved/ }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Trial passed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(await screen.findByText('Trial passed')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Globex Grid' })).toBeTruthy());
    expect(document.querySelector('.detail-head .badge')?.textContent).toBe('Approved');
  });

  it('shows the review queue with the pending evaluation branch', async () => {
    renderApp('/review');
    expect(await screen.findByRole('link', { name: 'eval/acme-pixel-queue-2026-05-03' })).toBeTruthy();
    expect(screen.getByText('Requests queued (1)')).toBeTruthy();
  });

  it('answers an unknown route and an unknown product without crashing', async () => {
    renderApp('/no/such/screen');
    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeTruthy();
    cleanup();
    renderApp('/products/ghost');
    expect(await screen.findByText(/No product with the id "ghost"/)).toBeTruthy();
  });
});

describe('Dossier component with hostile content', () => {
  it('renders scraped text as text and refuses unsafe links', () => {
    const base = demoDossiers['acme-sheets'] as DossierData;
    const hostile: DossierData = {
      ...base,
      summary: '<img src=x onerror=alert(1)> summary',
      fields: {
        ...base.fields,
        'ident.homepage': { value: 'javascript:alert(1)', state: 'verified', as_of: null, claims: ['c-001'] },
        'func.summary': { value: '<script>alert(1)</script>', state: 'made-up-state', as_of: null, claims: ['c-404'] },
      },
      sources: [{ id: 's-001', url: 'javascript:alert(2)', title: '<b>Title</b>', source_type: 'legal-page', retrieved: '2026-01-01' }],
      flags: [{ code: 'X-<i>', severity: 'high"onmouseover="x', text: '<a href="javascript:1">flag</a>', claims: [], fields: [] }],
    };
    const { container } = render(
      <MemoryRouter>
        <Dossier dossier={hostile} form={demoIndex.form} taxonomy={demoIndex.taxonomy} products={demoIndex.products} pendingReview />
      </MemoryRouter>,
    );
    expect(container.querySelector('script, img, b, i')).toBeNull();
    expect([...container.querySelectorAll('a')].every(a => !/^javascript:/i.test(a.getAttribute('href') ?? ''))).toBe(true);
    expect(container.querySelector('[onmouseover]')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy();
    expect(screen.getByText('Made up state')).toBeTruthy();
    expect(screen.getByText(/Pending review/)).toBeTruthy();
    expect(screen.getByText('c-404 (claim missing)')).toBeTruthy();
  });
});

describe('scorecards and product facets in the app', () => {
  it('shows a scored set with totals, a dash for unscored cells, the scenario toggle and gap drivers', async () => {
    renderApp('/compare?set=sheet-editor-scorecard');
    const card = await screen.findByRole('region', { name: 'Scorecard' });
    expect(within(card).getByText('47 / 60 (7 scored)')).toBeTruthy();
    expect(within(card).getByText('33 / 60 (7 scored)')).toBeTruthy();
    expect(within(card).getByText('— (0 scored)')).toBeTruthy();
    expect(within(card).getAllByLabelText('Not scored').length).toBe(7);
    expect(within(card).getAllByTitle('Excellent capability').length).toBeGreaterThan(0);
    const gap = screen.getByRole('region', { name: 'What drives the gap' });
    expect(within(gap).getAllByRole('listitem')[0]?.textContent).toContain('S1 Pivot tables: Acme Sheets ahead by 10');
    expect(screen.getByRole('link', { name: 'Edit set' }).getAttribute('href')).toBe('/compare/sheet-editor-scorecard/edit');

    fireEvent.click(screen.getByRole('button', { name: 'With vendor commitments' }));
    expect(await within(card).findByText('43 / 60 (7 scored)')).toBeTruthy();
    expect(within(gap).getAllByRole('listitem')[0]?.textContent).toContain('S3 Shared editing');
  });

  it('offers a new set from a subtype and saves it', async () => {
    renderApp('/compare?subtype=sheet-editor');
    const link = await screen.findByRole('link', { name: 'New set from this subtype' });
    expect(link.getAttribute('href')).toBe('/compare/new?subtype=sheet-editor');
    cleanup();
    renderApp('/compare/new?subtype=sheet-editor');
    expect(await screen.findByRole('heading', { level: 1, name: 'New comparison set' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Sheet editors' } });
    // The id must not collide with the existing "sheet-editors" set.
    expect(screen.getByText(/Id: sheet-editors-2/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add criterion' }));
    fireEvent.change(screen.getByLabelText('Criterion'), { target: { value: 'Exports pdf' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save set' }));
    expect(await screen.findByText('Comparison set saved.')).toBeTruthy();
    expect(await screen.findByRole('option', { name: 'Sheet editors', selected: true })).toBeTruthy();
    expect(localStorage.getItem('radar.setDraft.new')).toBeNull();
  });

  it('blocks an invalid set with inline problems and keeps the draft', async () => {
    renderApp('/compare/sheet-editor-scorecard/edit');
    expect(await screen.findByRole('heading', { level: 1, name: 'Edit set: Sheet editor scorecard' })).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText('Row id')[1] as HTMLElement, { target: { value: 'S1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save set' }));
    expect(await screen.findByText(/duplicate row id "S1"/)).toBeTruthy();
    expect(localStorage.getItem('radar.setDraft.sheet-editor-scorecard')).not.toBeNull();
  });

  it('shows the product facets and filters by studio', async () => {
    renderApp('/products/acme-sheets');
    expect(await screen.findByText(/Edits tabular sheets with formulas and pivot tables/)).toBeTruthy();
    expect(screen.getByText('Education, Healthcare')).toBeTruthy();
    expect(screen.getByText('Studio')).toBeTruthy();
    expect(screen.getByText('Demo')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sheet editor scorecard' })).toBeTruthy();
    cleanup();
    renderApp('/products?studio=workplace');
    expect(await screen.findByText('1 of 7 products')).toBeTruthy();
  });

  it('lists proposed comparison cells on the review screen', async () => {
    renderApp(`/review/branch?ref=${encodeURIComponent('eval/acme-pixel-queue-2026-05-03')}`);
    expect(await screen.findByRole('heading', { name: 'Proposed comparison cells' })).toBeTruthy();
    expect(screen.getAllByText(/adds Acme Pixel Queue to Render pipeline/).length).toBe(3);
    expect(screen.getByText(/skipped: no row with this id/)).toBeTruthy();
  });
});

describe('merging duplicates', () => {
  it('merges a product into another from its page: pick, preview, confirm', async () => {
    renderApp('/products/globex-grid');
    fireEvent.click(await screen.findByRole('link', { name: 'Merge into…' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Merge Globex Grid into another product' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Product to keep'), { target: { value: 'tabulate' } });
    fireEvent.click(await screen.findByRole('button', { name: /Initech Tabulate/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview merge' }));
    expect(await screen.findByText('globex-grid merged into initech-tabulate (aliases added: Globex Grid)')).toBeTruthy();
    expect(screen.getByText('data/products/globex-grid.json')).toBeTruthy();
    expect(screen.getByText(/2 deleted, in one commit/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Initech Tabulate' })).toBeTruthy();
    expect(screen.getByText('Globex Grid')).toBeTruthy(); // now an alias
  });

  it('lists open merge-plan entries; a single-product entry can only be declined', async () => {
    renderApp('/duplicates');
    expect(await screen.findByText('3 open of 3.')).toBeTruthy();
    const items = screen.getAllByRole('listitem').filter(li => li.classList.contains('merge-entry'));
    expect(items).toHaveLength(3);
    const single = items[1] as HTMLElement;
    expect(within(single).queryByRole('button', { name: 'Preview' })).toBeNull();
    fireEvent.click(within(single).getByRole('button', { name: 'Decline' }));
    fireEvent.change(within(single).getByLabelText('Reason for keeping them separate'), { target: { value: 'It is software' } });
    fireEvent.click(within(single).getByRole('button', { name: 'Record: keep separate' }));
    expect(await screen.findByText('2 open of 3.')).toBeTruthy();

    const pair = screen.getAllByRole('listitem').find(li => li.classList.contains('merge-entry') && li.textContent?.includes('Edition')) as HTMLElement;
    fireEvent.change(within(pair).getByLabelText('Keep'), { target: { value: 'acme-sheets-connector' } });
    fireEvent.click(within(pair).getByRole('button', { name: 'Preview' }));
    expect(await within(pair).findByText(/acme-sheets merged into acme-sheets-connector/)).toBeTruthy();
    fireEvent.click(within(pair).getByRole('button', { name: 'Apply: keep Acme Sheets Connector' }));
    expect(await screen.findByText('1 open of 3.')).toBeTruthy();
    fireEvent.click(screen.getByText('Decided (2)'));
    expect(screen.getByText(/kept separate \(It is software\)/)).toBeTruthy();
  });
});
