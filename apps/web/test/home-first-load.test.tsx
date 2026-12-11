// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, catHome, fakeApi, me, offerCard, ok, type Reply } from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// Review 09-12 (web M4): no read is asked twice on the first Home load (fixtures as home-modules).

const NOW = new Date('2026-11-20T06:00:00.000Z'); // 11:30 IST
const FRESH = '2026-11-20T05:45:00.000Z';
// Ruling 399: an old ledger read, still answered by this fake so a call would be seen.
const FY = '/ledger?from=2026-04-01&to=2026-11-19';
const MONTH = '/documents/summary?from=2026-11-01&to=2026-11-20';
const DOCS_FY = '/documents?from=2026-04-01&to=2026-11-20';

let n = 0;
const item = (over: Record<string, unknown>) => {
  n += 1;
  return {
    id: `5f1e2d3c-4b5a-4968-8776-${String(n).padStart(12, '0')}`,
    kind: 'document',
    code: 'IN',
    number: String(2000 + n),
    postedOn: '2026-10-03',
    dueOn: '2026-11-02',
    overdueDays: 18,
    amount: '50000.00',
    open: '50000.00',
    cheque: null,
    ...over,
  };
};

const outstanding = () =>
  ok({
    data: {
      overdue: '80000.00',
      dueIn7: '8000.00',
      dueLater: '12000.00',
      chequesInHand: '-15000.00',
      total: '85000.00',
      items: [
        item({ number: '1234', open: '30000.00' }),
        item({ number: '1235', dueOn: '2026-11-10', overdueDays: 10 }),
        item({
          number: '1301',
          postedOn: '2026-11-15',
          dueOn: '2026-11-25',
          overdueDays: null,
          amount: '8000.00',
          open: '8000.00',
        }),
        item({
          number: '1302',
          postedOn: '2026-11-16',
          dueOn: '2026-12-20',
          overdueDays: null,
          amount: '12000.00',
          open: '12000.00',
        }),
        item({
          number: '1303',
          postedOn: '2026-11-17',
          dueOn: '2026-12-21',
          overdueDays: null,
          amount: '1.00',
          open: '1.00',
        }),
        item({
          kind: 'cheque',
          code: 'RCT',
          number: '88',
          postedOn: '2026-11-18',
          dueOn: null,
          overdueDays: null,
          amount: '-15000.00',
          open: '-15000.00',
          cheque: { number: '004512', bank: 'Test Bank', date: '2026-11-22' },
        }),
      ],
    },
    asOf: FRESH,
  });

/** An old API's ledger answer: the app must never ask for it (Ruling 399). */
const ledger = () =>
  ok({
    data: {
      from: '2026-04-01',
      to: '2026-11-19',
      windowStart: '2026-04-01',
      opening: '0.00',
      debit: '100000.00',
      credit: '35000.00',
      closing: '65000.00',
      lines: [
        {
          date: '2026-04-10',
          code: 'IN',
          number: '1100',
          narration: 'Sales invoice',
          debit: '100000.00',
          credit: '0.00',
          balance: '100000.00',
          cancelled: false,
        },
        {
          date: '2026-06-02',
          code: 'CN',
          number: '7',
          narration: 'Credit note',
          debit: '0.00',
          credit: '5000.00',
          balance: '95000.00',
          cancelled: false,
        },
        {
          date: '2026-09-12',
          code: 'JE',
          number: '440',
          narration: 'Journal entry',
          debit: '0.00',
          credit: '0.00',
          balance: '95000.00',
          cancelled: false,
        },
        {
          date: '2026-11-18',
          code: 'RCT',
          number: '2628017',
          narration: 'Receipt',
          debit: '0.00',
          credit: '30000.00',
          balance: '65000.00',
          cancelled: false,
        },
      ],
    },
    asOf: FRESH,
  });

const recentDocs = () =>
  ok({
    data: {
      items: [
        {
          id: '5f1e2d3c-4b5a-4968-8776-000000000099',
          code: 'IN',
          number: '1400',
          date: '2026-11-19',
          dueOn: '2026-12-19',
          total: '11800.00',
          cancelled: false,
          status: 'due',
          pdf: true,
        },
      ],
      nextCursor: null,
    },
    asOf: FRESH,
  });

const monthDocs = () =>
  ok({
    data: {
      from: '2026-11-01',
      to: '2026-11-20',
      byType: {
        IN: { count: 4, total: '200000.00' },
        CN: { count: 1, total: '-5000.00' },
        GR: { count: 0, total: '0.00' },
      },
      byStatus: { paid: 1, part_paid: 0, due: 2, overdue: 1, credit: 1, cancelled: 0 },
    },
    asOf: FRESH,
  });

const summary = () =>
  ok({
    data: {
      outstanding: '85000.00',
      overdue: '80000.00',
      dueIn7: '8000.00',
      firm: { name: FIRM_A.name, cardCode: 'C-TEST-1' },
    },
    asOf: FRESH,
  });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  n = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function openAs(role: Role, routes: Record<string, Reply[]> = {}, hash = '') {
  window.history.replaceState(null, '', `/${hash}`);
  const m: Me = me({ role, firms: [{ ...FIRM_A, role }] });
  f.api({
    'GET /me': [ok(m)],
    'GET /account/summary': [summary()],
    'GET /account/outstanding': [outstanding()],
    [`GET ${MONTH}`]: [monthDocs()],
    [`GET ${FY}`]: [ledger()],
    [`GET ${DOCS_FY}`]: [recentDocs()],
    ...routes,
  });
  render(<App />);
  await screen.findByRole('banner');
}

describe('review 09-12 (web M4): the first Home load', () => {
  it('asks each read once (a copy the server just sent is not asked for again)', async () => {
    await openAs('owner', {
      'GET /catalogue/home': [catHome({ offers: [offerCard(1)] })],
      'GET /wishlist': [ok({ data: { items: [] }, asOf: FRESH })],
    });
    await screen.findByRole('region', { name: 'Total Receivable' });
    await waitFor(() => expect(f.sent('GET', '/wishlist').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    const calls = vi
      .mocked(fetch)
      .mock.calls.map(
        ([u, i]) => `${(i as RequestInit | undefined)?.method ?? 'GET'} ${String(u)}`,
      );
    const twice = calls.filter((c, k) => calls.indexOf(c) !== k);
    expect(twice).toEqual([]);
    expect(f.sent('GET', '/wishlist')).toHaveLength(1);
  }, 20_000);
});
