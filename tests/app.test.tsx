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
