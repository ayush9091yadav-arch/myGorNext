// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, type Reply } from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// Lets a test make the download helper itself throw (try/finally around it).
const throwOnDownload = vi.hoisted(() => ({ on: false }));
vi.mock('../src/account/download', async (orig) => {
  const real = await orig<typeof import('../src/account/download')>();
  return {
    ...real,
    downloadPdf: (...a: Parameters<typeof real.downloadPdf>) =>
      throwOnDownload.on ? Promise.reject(new Error('boom')) : real.downloadPdf(...a),
  };
});

const NOW = new Date('2026-11-20T06:00:00.000Z');
const FRESH = '2026-11-20T05:45:00.000Z';
const BASE = '/documents?from=2026-04-01&to=2026-11-20';

let n = 0;
const row = (over: Record<string, unknown> = {}) => {
  n += 1;
  return {
    id: `5f1e2d3c-4b5a-4968-8776-${String(n).padStart(12, '0')}`,
    code: 'IN',
    number: String(1000 + n),
    date: '2026-10-03',
    dueOn: '2026-11-02',
    total: '11800.00',
    cancelled: false,
    pdf: true,
    ...over,
  };
};
const page = (items: unknown[], nextCursor: string | null = null) =>
  ok({ data: { items, nextCursor }, asOf: FRESH });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  n = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  window.history.replaceState(null, '', '/#documents');
});
afterEach(() => {
  throwOnDownload.on = false;
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(role: Role, routes: Record<string, Reply[]>) {
  f.api({ 'GET /me': [ok(me({ role }))], ...routes });
  render(<App />);
  await screen.findByRole('heading', { name: 'Documents' });
  return userEvent.setup();
}

describe('documents', () => {
  it('lists documents with their columns', async () => {
    await open('purchaser', {
      [`GET ${BASE}`]: [
        page([
          row({ number: '1234' }),
          row({ code: 'CN', number: '77', dueOn: null, total: '-1000.00', cancelled: true }),
          row({ number: '1300', pdf: false }),
        ]),
      ],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Document', 'Due date', 'Status', 'Total (incl. GST)', 'PDF']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('03-10-2026');
    expect(rows[0]).toHaveTextContent('IN 1234');
    expect(rows[0]).toHaveTextContent('02-11-2026');
    expect(rows[0]).toHaveTextContent('₹11,800.00');
    expect(
      within(rows[0] as HTMLElement).getByRole('button', { name: 'Download PDF of IN 1234' }),
    ).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('CN 77');
    expect(rows[1]).toHaveTextContent('Cancelled');
    expect(within(rows[2] as HTMLElement).queryByRole('button')).toBeNull();
    expect(rows[2]).toHaveTextContent('PDF not available yet');
    expect(document.body.textContent).not.toMatch(/credit limit|available credit|stock|dealer/i);
  });

  it('documents filter and search build the query', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row()])],
      [`GET /documents?type=CN&from=2026-04-01&to=2026-11-20`]: [page([row({ code: 'CN' })])],
      [`GET /documents?type=CN&from=2026-04-01&to=2026-11-20&q=77`]: [page([])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    const types = screen.getByRole('group', { name: 'Document type' });
    expect(
      within(types)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['All', 'Invoices (IN)', 'Credit notes (CN)', 'Goods returns (GR)']);
    // phone labels are the codes; the full name stays the accessible name and the title
    expect(
      within(types)
        .getAllByRole('button')
        .map((b) => b.querySelector('.seg-short')?.textContent),
    ).toEqual(['All', 'IN', 'CN', 'GR']);
    expect(within(types).getByRole('button', { name: 'Invoices (IN)' })).toHaveAttribute(
      'title',
      'Invoices (IN)',
    );
    expect(within(types).getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(types).getByRole('button', { name: 'Credit notes (CN)' }));
    await waitFor(() =>
      expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20')).toHaveLength(1),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Search by number' }), '77');
    // Debounced: one request for the whole word, none for "7".
    await waitFor(() =>
      expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20&q=77')).toHaveLength(
        1,
      ),
    );
    expect(f.sent('GET', '/documents?type=CN&from=2026-04-01&to=2026-11-20&q=7')).toHaveLength(0);
    expect(await screen.findByText('No documents found')).toBeInTheDocument();
  });

  it('viewer sees no PDF button', async () => {
    await open('viewer', { [`GET ${BASE}`]: [page([row(), row({ pdf: false })])] });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(within(table).queryByRole('button')).toBeNull();
    expect(within(table).queryByText(/PDF/)).toBeNull();
  });

  it('load more appends the next page', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row(), row()], 'c-2')],
      [`GET ${BASE}&cursor=c-2`]: [page([row({ number: '9001' })], null)],
    });
    const table = await screen.findByRole('table', { name: /Documents/ });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    expect(within(table).getByText('IN 9001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('a document PDF over the limit says so', async () => {
    const r = row({ number: '1234' });
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([r])],
      [`GET /documents/${r.id}/pdf`]: [
        { status: 429, body: { error: { code: 'rate_limited', message: 'x', requestId: 'r' } } },
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Download PDF of IN 1234' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many downloads. Try again later.',
    );
  });

  it('a row without a PDF keeps the amount column and says so on line 2', async () => {
    await open('owner', { [`GET ${BASE}`]: [page([row(), row({ number: '1300', pdf: false })])] });
    const table = await screen.findByRole('table', { name: /Documents/ });
    const [withPdf, without] = within(table).getAllByRole('row').slice(1) as HTMLElement[];
    expect(withPdf?.className).not.toContain('no-file');
    expect(without?.className).toContain('no-file');
    const last = within(without as HTMLElement)
      .getAllByRole('cell')
      .at(-1);
    expect(last).toHaveTextContent('PDF not available yet');
    expect(last?.className).toContain('row-sub');
  });

  it('a count line shows when a type or a search narrows the list', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row(), row()])],
      [`GET /documents?type=IN&from=2026-04-01&to=2026-11-20`]: [page([row(), row()], 'c-9')],
      [`GET /documents?type=GR&from=2026-04-01&to=2026-11-20`]: [page([row({ code: 'GR' })])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    expect(screen.queryByRole('status')).toBeNull();
    const types = screen.getByRole('group', { name: 'Document type' });
    await user.click(within(types).getByRole('button', { name: 'Invoices (IN)' }));
    expect(await screen.findByText('2 documents shown, more to load')).toBeInTheDocument();
    await user.click(within(types).getByRole('button', { name: 'Goods returns (GR)' }));
    expect(await screen.findByText('1 document')).toBeInTheDocument();
  });

  it('the search clear button empties the search', async () => {
    const user = await open('owner', {
      [`GET ${BASE}`]: [page([row()]), page([row()])],
      [`GET ${BASE}&q=12`]: [page([])],
    });
    await screen.findByRole('table', { name: /Documents/ });
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    const box = screen.getByRole('searchbox', { name: 'Search by number' });
    await user.type(box, '12');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('a download that throws never leaves the PDF buttons busy', async () => {
    const r = row({ number: '1234' });
    const user = await open('owner', { [`GET ${BASE}`]: [page([r])] });
    throwOnDownload.on = true;
    const btn = await screen.findByRole('button', { name: 'Download PDF of IN 1234' });
    await user.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The PDF could not be downloaded. Try again.',
    );
    expect(btn).not.toBeDisabled();
    expect(btn).not.toHaveAttribute('aria-busy');
  });
});
