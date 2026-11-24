// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, stale } from './helpers/fake-api';
import rolled from './fixtures/rolled-outstanding.json';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

const NOW = new Date('2026-11-20T06:00:00.000Z');
const FRESH = '2026-11-20T05:45:00.000Z';

const doc = (over: Record<string, unknown>) => ({
  id: '5f1e2d3c-4b5a-4968-8776-655443322110',
  kind: 'document',
  code: 'IN',
  number: '1234',
  postedOn: '2026-10-03',
  dueOn: '2026-11-02',
  overdueDays: 18,
  amount: '50000.00',
  open: '30000.00',
  cheque: null,
  ...over,
});

const outstanding = {
  overdue: '30000.00',
  dueIn7: '8000.00',
  dueLater: '12000.00',
  chequesInHand: '-15000.00',
  total: '35000.00',
  items: [
    doc({}),
    doc({
      id: '5f1e2d3c-4b5a-4968-8776-655443322111',
      number: '1301',
      postedOn: '2026-11-15',
      dueOn: '2026-11-25',
      overdueDays: null,
      amount: '8000.00',
      open: '8000.00',
    }),
    doc({
      id: '5f1e2d3c-4b5a-4968-8776-655443322113',
      code: 'CN',
      number: '77',
      postedOn: '2026-11-10',
      dueOn: null,
      overdueDays: null,
      amount: '-1000.00',
      open: '-1000.00',
    }),
    {
      id: '5f1e2d3c-4b5a-4968-8776-655443322112',
      kind: 'cheque',
      code: 'RCT',
      number: '88',
      postedOn: '2026-11-18',
      dueOn: null,
      overdueDays: null,
      amount: '-15000.00',
      open: '-15000.00',
      cheque: { number: '004512', bank: 'Test Bank', date: '2026-11-22' },
    },
  ],
};

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  window.history.replaceState(null, '', '/#outstanding');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(body: unknown, role: 'viewer' | 'owner' = 'viewer', routes = {}) {
  f.api({
    'GET /me': [ok(me({ role }))],
    'GET /account/outstanding': [body as never],
    ...routes,
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Outstanding' });
}

describe('outstanding', () => {
  it('outstanding lists documents and cheques', async () => {
    await open(ok({ data: outstanding, asOf: FRESH }));
    const buckets = await screen.findByRole('region', { name: 'Outstanding by due date' });
    const row = (name: string | RegExp) => within(buckets).getByText(name).closest('div');
    expect(row('Overdue')).toHaveTextContent('₹30,000.00');
    expect(row('Due in 7 days')).toHaveTextContent('₹8,000.00');
    // review P0 point 51: every bucket is summed from its own open items (gross), and the
    // credits to adjust are their own line (this fixture has no bill due later)
    expect(row('Due later')).toHaveTextContent('₹0.00');
    expect(row('Credits to adjust')).toHaveTextContent('−₹1,000.00');
    expect(row('Cheques in hand')).toHaveTextContent('₹15,000.00 Cr');
    expect(row(/^Total outstanding/)).toHaveTextContent(
      'Total outstanding (incl. cheques in hand)₹35,000.00 Dr',
    );
    // Ruling 399: no line ties the total to a ledger balance any more.
    expect(within(buckets).queryByText(/^Less cheques in hand/)).toBeNull();

    // the total leads, with the ageing of what is owed under it
    const money = screen.getByRole('region', { name: 'Total outstanding' });
    expect(money).toHaveTextContent('₹35,000.00 Dr');
    expect(money).toHaveTextContent('Amounts include GST');
    expect(money).toHaveTextContent('less credits to adjust ₹1,000.00');
    expect(
      within(money).getByRole('region', { name: 'Ageing of what is owed' }),
    ).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Open items' });
    expect(
      within(table.querySelector('thead') as HTMLElement)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Document', 'Date', 'Due date', 'Status', 'Amount', 'Balance due']);
    const rows = within(table).getAllByRole('row').slice(1);
    // grouped overdue first, then due in 7 days, credits to adjust, cheques in hand
    expect(rows.filter((r) => r.classList.contains('grp')).map((r) => r.textContent)).toEqual([
      'Overdue1 item, ₹30,000.00',
      'Due in 7 days1 item, ₹8,000.00',
      'Credits to adjust1 item, ₹1,000.00 Cr',
      'Cheques in hand1 item, ₹15,000.00 Cr',
    ]);
    const cells = (r: HTMLElement) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent);
    const items = rows.filter((r) => !r.classList.contains('grp'));
    expect(cells(items[0] as HTMLElement)).toEqual([
      'IN 1234',
      '03-10-2026',
      '02-11-2026',
      'Overdue 18 d',
      'of ₹50,000.00',
      '₹30,000.00',
    ]);
    // phone: a partly settled row names the full amount after the balance
    expect(within(items[0] as HTMLElement).getByText(/^of/)).toHaveClass('ph-only');
    expect(cells(items[1] as HTMLElement)).toEqual([
      'IN 1301',
      '15-11-2026',
      '25-11-2026',
      'Due in 5 d',
      '₹8,000.00',
      '₹8,000.00',
    ]);
    expect(cells(items[2] as HTMLElement)).toEqual([
      'CN 77',
      '10-11-2026',
      '—',
      'Credit',
      '₹1,000.00 Cr',
      '₹1,000.00 Cr',
    ]);
    expect(cells(items[3] as HTMLElement)).toEqual([
      'Cheque 004512 Test Bank',
      '22-11-2026',
      '—',
      'In hand',
      '₹15,000.00 Cr',
      '₹15,000.00 Cr',
    ]);

    // chips narrow the list to one group
    const user = userEvent.setup();
    const chips = screen.getByRole('group', { name: 'Show' });
    await user.click(within(chips).getByRole('button', { name: /^Overdue/ }));
    expect(
      within(table)
        .getAllByRole('row')
        .filter((r) => r.classList.contains('row')),
    ).toHaveLength(1);
    await user.click(within(chips).getByRole('button', { name: /^All/ }));
    expect(
      within(table)
        .getAllByRole('row')
        .filter((r) => r.classList.contains('row')),
    ).toHaveLength(4);
    expect(screen.queryByText(/^Updated /)).toBeNull();
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
    expect(document.body.textContent).not.toMatch(/pay now|order|whatsapp/i);
  });

  it('nothing outstanding empty state', async () => {
    await open(
      ok({
        data: {
          overdue: '0.00',
          dueIn7: '0.00',
          dueLater: '0.00',
          chequesInHand: '0.00',
          total: '0.00',
          items: [],
        },
        asOf: FRESH,
      }),
    );
    expect(await screen.findByText('Nothing outstanding')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('stale outstanding shows no figures', async () => {
    await open(stale('2026-11-18T12:40:00.000Z'));
    expect(await screen.findByText(/are being refreshed/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(document.body.textContent).not.toMatch(/₹/);
  });

  it('a failed load says so and offers a retry', async () => {
    await open({
      status: 500,
      body: { error: { code: 'internal', message: 'x', requestId: 'r' } },
    });
    expect(
      await screen.findByText('Your account figures could not be loaded.'),
    ).toBeInTheDocument();
    f.api({ 'GET /account/outstanding': [ok({ data: outstanding, asOf: FRESH })] });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Open items' })).toBeInTheDocument();
  });

  it('Ruling 399: no ledger figure, line or link on Outstanding, even if an old API sends one', async () => {
    await open(
      ok({ data: { ...outstanding, ledgerBalance: '51000.00', tiesToLedger: true }, asOf: FRESH }),
    );
    const buckets = await screen.findByRole('region', { name: 'Outstanding by due date' });
    expect(within(buckets).queryByText(/^Less cheques in hand/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/ledger|statement|51,000/i);
    expect(document.querySelector('a[href="#ledger"]')).toBeNull();
    expect(screen.queryByText('Last payment')).toBeNull();
    // The figures from the open documents still show.
    expect(
      within(buckets)
        .getByText(/^Total outstanding/)
        .closest('div'),
    ).toHaveTextContent('₹35,000.00 Dr');
  });

  it('rolled lines from the sync-to-API run read as overdue (Ruling 98)', async () => {
    // The body the API answered in apps/api/test/rolled-e2e.test.ts.
    vi.setSystemTime(new Date('2026-11-20T06:00:00.000Z'));
    await open(ok({ ...rolled, asOf: FRESH }));
    const table = await screen.findByRole('table', { name: 'Open items' });
    const rowOf = (label: string) =>
      within(table).getByText(label, { selector: '.c-no' }).closest('tr') as HTMLElement;
    const opening = rowOf('Opening balance (before 1-Apr-2026)');
    expect(opening.querySelector('.c-due')).toHaveTextContent(/^Overdue$/);
    expect(opening.querySelector('.c-status')).toHaveTextContent('Overdue');
    expect(opening.closest('tbody')).toHaveClass('grp-overdue');
    // The rolled cheque line is named as it is, not "Cheque Cheques in hand …".
    const cheques = rowOf('Cheques in hand (before 1-Apr-2026)');
    expect(cheques.querySelector('.c-doc')).toHaveTextContent(/^Cheques in hand \(before/);
    expect(cheques.querySelector('.c-due')).toHaveTextContent('—');
    expect(document.body.textContent).not.toMatch(/Cheque Cheques/);
    // Ruling 399: no ledger figure.
    expect(document.body.textContent).not.toMatch(/Ledger balance|4,132\.85 Dr = /);
  });
});

describe('outstanding rows open their document (Ruling 385)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: '5f1e2d3c-4b5a-4968-8776-000000000901',
    code: 'IN',
    number: '1234',
    date: '2026-10-03',
    dueOn: '2026-11-02',
    total: '50000.00',
    cancelled: false,
    status: 'part_paid',
    pdf: true,
    ...over,
  });
  const found = (items: unknown[]) => ok({ data: { items, nextCursor: null }, asOf: FRESH });
  const data = ok({ data: outstanding, asOf: FRESH });

  it('an IN row opens the invoice; Back returns to Outstanding at the same scroll', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    await open(data, 'owner', {
      'GET /documents?type=IN&q=1234': [found([row({ number: '12345' }), row()])],
    });
    const user = userEvent.setup();
    const btn = await screen.findByRole('button', { name: 'Open IN 1234' });
    expect(btn.closest('tr')).toHaveClass('is-link');
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    await user.click(btn);
    expect(await screen.findByRole('heading', { name: /Invoice 1234/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Outstanding' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Outstanding$/ }));
    expect(await screen.findByRole('heading', { name: 'Outstanding' })).toBeInTheDocument();
    await new Promise((r) => requestAnimationFrame(r));
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('a click anywhere on a CN row opens the credit note', async () => {
    await open(data, 'owner', {
      'GET /documents?type=CN&q=77': [found([row({ code: 'CN', number: '77', dueOn: null })])],
    });
    const user = userEvent.setup();
    const btn = await screen.findByRole('button', { name: 'Open CN 77' });
    await user.click(btn.closest('tr')?.querySelector('.c-open') as HTMLElement);
    expect(await screen.findByRole('heading', { name: /Credit note 77/ })).toBeInTheDocument();
    expect(f.sent('GET', '/documents?type=CN&q=77')).toHaveLength(1);
  });

  it('a cheque row stays plain', async () => {
    await open(data, 'owner');
    await screen.findByRole('button', { name: 'Open IN 1234' });
    expect(screen.queryByRole('button', { name: /^Open (RCT|Cheque)/ })).toBeNull();
    const cheque = screen.getByText('Cheque 004512').closest('tr');
    expect(cheque).not.toHaveClass('is-link');
  });

  it("a viewer's rows are not clickable (no documents.pdf): no button, no request", async () => {
    await open(data);
    await screen.findByRole('table', { name: 'Open items' });
    expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
    expect(document.querySelector('tr.is-link')).toBeNull();
    expect(f.sent('GET', '/documents?type=IN&q=1234')).toHaveLength(0);
  });

  it('a document not in myGroNext says so in the row, not as an error', async () => {
    await open(data, 'owner', { 'GET /documents?type=IN&q=1234': [found([])] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByText('Details not available for this document')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Outstanding' })).toBeInTheDocument();
  });
});
