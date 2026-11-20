// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeApi, me, ok, stale } from './helpers/fake-api';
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

async function open(body: unknown) {
  f.api({ 'GET /me': [ok(me({ role: 'viewer' }))], 'GET /account/outstanding': [body as never] });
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
    expect(row('Due later')).toHaveTextContent('₹12,000.00');
    expect(row('Cheques in hand')).toHaveTextContent('₹15,000.00 Cr');
    expect(row(/^Total outstanding/)).toHaveTextContent(
      'Total outstanding (incl. cheques in hand)₹35,000.00 Dr',
    );
    // Ruling R15: one line ties the total to the ledger (total − cheques in hand)
    expect(within(buckets).getByText(/^Less cheques in hand/)).toHaveTextContent(
      'Less cheques in hand, already credited in ledger: ₹15,000.00 Cr = Ledger balance ₹50,000.00 Dr',
    );

    const docs = screen.getByRole('table', { name: 'Open documents' });
    expect(
      within(docs)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Document', 'Due date', 'Overdue days', 'Amount', 'Balance due']);
    const first = within(docs).getAllByRole('row')[1] as HTMLElement;
    expect(
      within(first)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual([
      '03-10-2026',
      'IN 1234',
      '02-11-2026',
      '18',
      'Balance ₹30,000.00 of ₹50,000.00',
      '₹30,000.00',
    ]);
    // phone: the partly settled row names both figures; the right column is captioned once
    expect(within(first).getByText(/^Balance ₹30,000.00 of/)).toHaveClass('ph-only');
    expect(docs.querySelector('caption .cap-col')).toHaveTextContent('Balance due');
    expect(within(docs).getByText('CN 77').closest('tr')).toHaveTextContent('₹1,000.00 Cr');
    expect(within(docs).queryByText(/004512/)).toBeNull();

    const cheques = screen.getByRole('table', { name: 'Cheques in hand' });
    expect(
      within(cheques)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Cheque', 'Bank', 'Date', 'Amount']);
    const c = within(cheques).getAllByRole('row')[1] as HTMLElement;
    expect(
      within(c)
        .getAllByRole('cell')
        .map((x) => x.textContent),
    ).toEqual(['004512', 'Test Bank', '22-11-2026', '₹15,000.00 Cr']);
    expect(screen.getByText('Updated 20-11-2026, 11:15')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/credit limit|available|stock|dealer/i);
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
    expect(await screen.findByRole('table', { name: 'Open documents' })).toBeInTheDocument();
  });
});
