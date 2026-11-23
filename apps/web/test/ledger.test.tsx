// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Permission, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, type Reply } from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// Lets a test take one permission away (no real role has ledger.view without ledger.pdf).
const deny = vi.hoisted(() => new Set<string>());
vi.mock('@mygronext/shared', async (orig) => {
  const real = await orig<typeof import('@mygronext/shared')>();
  return { ...real, can: (r: Role, p: Permission) => !deny.has(p) && real.can(r, p) };
});

const NOW = new Date('2026-11-20T06:00:00.000Z'); // 11:30 IST
const FRESH = '2026-11-20T05:45:00.000Z';
const THIS_FY = '/ledger?from=2026-04-01&to=2026-11-19';

const line = (over: Record<string, unknown>) => ({
  date: '2026-04-10',
  code: 'IN',
  number: '1234',
  narration: 'Sales',
  debit: '50000.00',
  credit: '0.00',
  balance: '60000.00',
  cancelled: false,
  ...over,
});

const statement = (over: Record<string, unknown> = {}) =>
  ok({
    data: {
      from: '2026-04-01',
      to: '2026-11-19',
      windowStart: '2026-04-01',
      opening: '10000.00',
      debit: '50000.00',
      credit: '20000.00',
      closing: '40000.00',
      lines: [
        line({}),
        line({
          date: '2026-05-02',
          code: 'RCT',
          number: '88',
          narration: 'Payment received',
          debit: '0.00',
          credit: '20000.00',
          balance: '40000.00',
        }),
        line({
          date: '2026-05-03',
          code: 'IN',
          number: '1240',
          narration: 'Sales',
          debit: '0.00',
          credit: '0.00',
          balance: '40000.00',
          cancelled: true,
        }),
      ],
      ...over,
    },
    asOf: FRESH,
  });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  window.history.replaceState(null, '', '/#ledger');
});
afterEach(() => {
  cleanup();
  deny.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(routes: Record<string, Reply[]> = { [`GET ${THIS_FY}`]: [statement()] }) {
  f.api({ 'GET /me': [ok(me({ role: 'accounts' }))], ...routes });
  render(<App />);
  await screen.findByRole('heading', { name: 'Ledger' });
  return userEvent.setup();
}

describe('ledger', () => {
  it('date range starts at DATA_START and is clamped to yesterday', async () => {
    const user = await open({
      [`GET ${THIS_FY}`]: [statement(), statement()],
      'GET /ledger?from=2026-10-01&to=2026-11-19': [statement()],
    });
    const trigger = screen.getByRole('button', { name: /01-04-2026 – 19-11-2026/ });
    await user.click(trigger);
    const pop = screen.getByRole('dialog', { name: 'Choose dates' });
    const from = within(pop).getByLabelText('From');
    const to = within(pop).getByLabelText('To');
    // owner decision 20-11-2026: nothing before 01-04-2026
    expect(from).toHaveAttribute('min', '2026-04-01');
    expect(from).toHaveAttribute('max', '2026-11-19');
    expect(to).toHaveAttribute('min', '2026-04-01');
    expect(to).toHaveAttribute('max', '2026-11-19');
    // "Last financial year" ends before the data start: not offered
    expect(
      within(pop)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'This month',
      'Last month',
      'This quarter',
      'This financial year',
      'Cancel',
      'Apply',
    ]);
    expect(within(pop).getByText('Dates go back to 01-04-2026.')).toBeInTheDocument();

    // Escape closes and gives focus back to the trigger.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();

    // A preset fills the two dates (also shown as dd-MM-yyyy); Apply loads that period.
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'This quarter' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-11-19');
    const dmy = [...screen.getByRole('dialog').querySelectorAll('.range-dmy')].map(
      (e) => e.textContent,
    );
    expect(dmy).toEqual(['01-10-2026', '19-11-2026']);
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(f.sent('GET', '/ledger?from=2026-10-01&to=2026-11-19')).toHaveLength(1),
    );
    expect(screen.getByRole('button', { name: /01-10-2026 – 19-11-2026/ })).toBeInTheDocument();

    // A day typed before the data start says so at once, and Apply waits.
    await user.click(screen.getByRole('button', { name: /01-10-2026 – 19-11-2026/ }));
    const pop2 = screen.getByRole('dialog');
    const f2 = screen.getByLabelText('From');
    const t2 = screen.getByLabelText('To');
    const applyBtn = within(pop2).getByRole('button', { name: 'Apply' });
    await user.clear(f2);
    await user.type(f2, '2026-03-01');
    expect(within(pop2).getByRole('alert')).toHaveTextContent('Statement starts 01-04-2026.');
    expect(f2).toHaveAttribute('aria-invalid', 'true');
    expect(applyBtn).toBeDisabled();
    // ...and a day after today
    await user.clear(f2);
    await user.type(f2, '2026-10-01');
    expect(within(pop2).queryByRole('alert')).toBeNull();
    expect(applyBtn).toBeEnabled();
    await user.clear(t2);
    await user.type(t2, '2027-01-01');
    expect(within(pop2).getByRole('alert')).toHaveTextContent(
      'Choose a date up to yesterday, 19-11-2026.',
    );
    expect(applyBtn).toBeDisabled();
    await user.click(applyBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(f.sent('GET', '/ledger?from=2026-10-01&to=2027-01-01')).toHaveLength(0);
  });

  it('a start after the end is not applied', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: /01-04-2026 – 19-11-2026/ }));
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-11-15');
    const to = screen.getByLabelText('To');
    await user.clear(to);
    await user.type(to, '2026-06-01');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose a start date on or before the end date.',
    );
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('ledger shows opening, lines and closing without ageing', async () => {
    await open();
    const figs = await screen.findByRole('region', { name: 'Statement totals' });
    const cell = (name: string) => within(figs).getByText(name).closest('div');
    expect(cell('Opening')).toHaveTextContent('₹10,000.00 Dr');
    expect(cell('Debit')).toHaveTextContent('₹50,000.00');
    expect(cell('Credit')).toHaveTextContent('₹20,000.00');
    expect(cell('Closing')).toHaveTextContent('₹40,000.00 Dr');

    const table = screen.getByRole('table', { name: /Transactions/ });
    expect(
      within(table.querySelector('thead') as HTMLElement)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Document', 'Particulars', 'Debit', 'Credit', 'Balance']);
    // month headings group the lines: "April 2026, 1 entry, debit …"
    const groups = within(table)
      .getAllByRole('row')
      .filter((r) => r.classList.contains('grp'));
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveTextContent(/^April 2026\s*1 entry, debit ₹50,000.00, credit ₹0.00$/);
    expect(groups[1]).toHaveTextContent(/^May 2026/);
    const all = within(table)
      .getAllByRole('row')
      .slice(1)
      .filter((r) => !r.classList.contains('grp'));
    // Ruling R16: Opening balance first, then the lines, then totals and Closing (as the PDF)
    expect(all).toHaveLength(6);
    const cells = (r: HTMLElement | undefined) =>
      within(r as HTMLElement)
        .getAllByRole('cell')
        .map((c) => c.textContent);
    expect(cells(all[0])).toEqual(['01-04-2026', '', 'Opening balance', '', '', '₹10,000.00 Dr']);
    expect(cells(all[4])).toEqual(['', '', 'Total', '₹50,000.00', '₹20,000.00', '']);
    expect(cells(all[5])).toEqual(['19-11-2026', '', 'Closing balance', '', '', '₹40,000.00 Dr']);
    const rows = all.slice(1, 4);
    expect(
      within(rows[0] as HTMLElement)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['10-04-2026', 'IN 1234', 'Sales', '₹50,000.00', '', '₹60,000.00 Dr']);
    expect(rows[1]).toHaveTextContent('RCT 88');
    expect(rows[1]).toHaveTextContent('₹20,000.00');
    const cancelled = rows[2] as HTMLElement;
    expect(cancelled).toHaveClass('void');
    expect(cancelled).toHaveTextContent(/Sales \(cancelled\)/);

    expect(screen.queryByText(/^Updated /)).toBeNull();
    expect(document.body.textContent).not.toMatch(/overdue|due|ageing|aging/i);
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
  });

  it('phone shows the latest 25 lines and loads the earlier ones on request', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q === '(max-width: 639px)',
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const many = Array.from({ length: 30 }, (_, i) =>
      line({ number: String(5000 + i), date: '2026-06-01' }),
    );
    const user = await open({ [`GET ${THIS_FY}`]: [statement({ lines: many })] });
    const table = await screen.findByRole('table', { name: /Transactions/ });
    const numbers = () =>
      within(table)
        .getAllByRole('cell')
        .filter((c) => /^IN 50\d\d$/.test(c.textContent ?? ''))
        .map((c) => c.textContent);
    expect(numbers()).toHaveLength(25);
    expect(numbers()[0]).toBe('IN 5005');
    expect(numbers().at(-1)).toBe('IN 5029');
    // opening still first, closing still last
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Opening balance');
    expect(rows.at(-1)).toHaveTextContent('Closing balance');
    await user.click(screen.getByRole('button', { name: 'Load more (5 earlier)' }));
    expect(numbers()).toHaveLength(30);
    expect(numbers()[0]).toBe('IN 5000');
    expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull();
  });

  it('desktop shows every line', async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      line({ number: String(5000 + i), date: '2026-06-01' }),
    );
    await open({ [`GET ${THIS_FY}`]: [statement({ lines: many })] });
    const table = await screen.findByRole('table', { name: /Transactions/ });
    expect(
      within(table)
        .getAllByRole('cell')
        .filter((c) => /^IN 50\d\d$/.test(c.textContent ?? '')),
    ).toHaveLength(30);
    expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull();
  });

  it('a period with no lines says so', async () => {
    await open({
      [`GET ${THIS_FY}`]: [
        statement({ lines: [], debit: '0.00', credit: '0.00', closing: '10000.00' }),
      ],
    });
    expect(await screen.findByText('No transactions in this period')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('download PDF hidden without ledger.pdf', async () => {
    deny.add('ledger.pdf');
    await open();
    await screen.findByRole('region', { name: 'Statement totals' });
    expect(screen.queryByRole('button', { name: 'Download PDF' })).toBeNull();
  });

  it('download PDF fetches the statement as a file', async () => {
    const createObjectURL = vi.fn(() => 'blob:ledger');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicked: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(`${this.href}|${this.download}`);
    });
    const user = await open({
      [`GET ${THIS_FY}`]: [statement()],
      'GET /ledger/pdf?from=2026-04-01&to=2026-11-19': [{ status: 200, body: 'pdf' }],
    });
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(clicked).toEqual(['blob:ledger|ledger-2026-04-01-2026-11-19.pdf']));
    const fetchMock = vi.mocked(fetch);
    const [, init] =
      fetchMock.mock.calls.find(([u]) => String(u).startsWith('/v1/ledger/pdf')) ?? [];
    expect(init).toMatchObject({ method: 'GET', credentials: 'include' });
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:ledger'), {
      timeout: 2000,
    });
    spy.mockRestore();
  });

  it('429 shows the download limit message', async () => {
    const user = await open({
      [`GET ${THIS_FY}`]: [statement()],
      'GET /ledger/pdf?from=2026-04-01&to=2026-11-19': [
        { status: 429, body: { error: { code: 'rate_limited', message: 'x', requestId: 'r' } } },
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many downloads. Try again later.',
    );
  });
});

describe('ledger rows open their document (Ruling 349)', () => {
  const doc = (over: Record<string, unknown> = {}) => ({
    id: '5f1e2d3c-4b5a-4968-8776-000000000901',
    code: 'IN',
    number: '1234',
    date: '2026-04-10',
    dueOn: '2026-05-10',
    total: '50000.00',
    cancelled: false,
    status: 'due',
    pdf: true,
    ...over,
  });
  const found = (items: unknown[]) => ok({ data: { items, nextCursor: null }, asOf: FRESH });

  it('tapping an IN row opens the invoice; Back returns to the ledger', async () => {
    const user = await open({
      [`GET ${THIS_FY}`]: [statement()],
      'GET /documents?type=IN&q=1234': [found([doc({ number: '12345' }), doc()])],
    });
    const btn = await screen.findByRole('button', { name: 'Open IN 1234' });
    // receipts stay plain rows
    expect(screen.queryByRole('button', { name: /Open RCT/ })).toBeNull();
    await user.click(btn);
    expect(await screen.findByRole('heading', { name: /Invoice 1234/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ledger' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Ledger/ }));
    expect(await screen.findByRole('heading', { name: 'Ledger' })).toBeInTheDocument();
  });

  it('tapping a CN row opens the credit note', async () => {
    const cn = line({
      date: '2026-06-01',
      code: 'CN',
      number: '77',
      narration: 'Credit note',
      debit: '0.00',
      credit: '500.00',
      balance: '39500.00',
    });
    const user = await open({
      [`GET ${THIS_FY}`]: [statement({ lines: [cn] })],
      'GET /documents?type=CN&q=77': [found([doc({ code: 'CN', number: '77', dueOn: null })])],
    });
    await user.click(await screen.findByRole('button', { name: 'Open CN 77' }));
    expect(await screen.findByRole('heading', { name: /Credit note 77/ })).toBeInTheDocument();
  });

  it('a role without the document detail sees plain rows (no button, no request)', async () => {
    deny.add('documents.pdf');
    await open();
    await screen.findByText('Payment received');
    expect(screen.queryByRole('button', { name: /^Open (IN|CN|GR) / })).toBeNull();
    expect(f.sent('GET', '/documents?type=IN&q=1234')).toHaveLength(0);
  });

  it('a document not in the portal says so in the row, not as an error', async () => {
    const user = await open({
      [`GET ${THIS_FY}`]: [statement()],
      'GET /documents?type=IN&q=1234': [found([])],
    });
    await user.click(await screen.findByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByText('Details not available for this document')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Ledger' })).toBeInTheDocument();
  });
});
