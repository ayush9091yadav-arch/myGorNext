// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, type Reply } from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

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
    ).toEqual(['Date', 'Document', 'Due date', 'Total (incl. GST)', 'Status', 'PDF']);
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
        .map((b) => b.textContent),
    ).toEqual(['All', 'Invoices (IN)', 'Credit notes (CN)', 'Goods returns (GR)']);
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
});
