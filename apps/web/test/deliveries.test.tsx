// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_PROMISE_KEYS } from '@mygronext/shared';
import { App } from '../src/App';
import { periodRange } from '../src/account/Deliveries';
import { settle } from './helpers/settle';
import { fakeApi, me, ok } from './helpers/fake-api';

// 2026-11-20 11:30 IST. Every number below is made up.
const NOW = new Date('2026-11-20T06:00:00.000Z');
const FRESH = '2026-11-20T05:45:00.000Z';
const uuid = (n: number) => `5f1e2d3c-4b5a-4968-8776-${String(n).padStart(12, '0')}`;
const LAST30 = 'GET /deliveries?from=2026-10-22&to=2026-11-20';
const FY = 'GET /deliveries?from=2026-04-01&to=2026-11-20';

const items = [
  {
    id: uuid(1),
    number: '2630071',
    date: '2026-11-19',
    state: 'invoiced',
    lrNumber: null,
    lrDate: null,
    deliveredOn: null,
  },
  {
    id: uuid(2),
    number: '2630070',
    date: '2026-11-18',
    state: 'dispatched',
    lrNumber: 'GJ01-004417',
    lrDate: '2026-11-18',
    deliveredOn: null,
  },
  {
    id: uuid(3),
    number: '2630066',
    date: '2026-11-17',
    state: 'out_for_delivery',
    lrNumber: 'GJ01-004390',
    lrDate: '2026-11-17',
    deliveredOn: null,
  },
  {
    id: uuid(4),
    number: '2630052',
    date: '2026-10-28',
    state: 'delivered',
    lrNumber: null,
    lrDate: '2026-10-28',
    deliveredOn: '2026-10-30',
  },
];

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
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

describe('deliveries', () => {
  it('feature off: no shortcut, and #deliveries opens Home without asking the API', async () => {
    window.history.replaceState(null, '', '/#deliveries');
    f.api({ 'GET /me': [ok(me())] });
    render(<App />);
    await screen.findByRole('navigation', { name: 'Main' });
    await settle();
    expect(screen.queryByRole('heading', { name: 'Deliveries' })).toBeNull();
    expect(f.sent('GET', LAST30)).toHaveLength(0);
    window.history.replaceState(null, '', '/#account');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const cuts = await screen.findByRole('list', { name: 'Shortcuts' });
    expect(within(cuts).queryByRole('link', { name: 'Deliveries' })).toBeNull();
  });

  it('feature on: cards by month, past facts only (reached by #deliveries, owner 28-11)', async () => {
    // owner 28-11: no Deliveries shortcut on You (status lives on each invoice); the route stays
    window.history.replaceState(null, '', '/#deliveries');
    f.api({
      'GET /me': [
        ok(me({ features: { deliveries: true, messages: false, ordering: false, push: false } })),
      ],
      [LAST30]: [ok({ data: { items }, asOf: FRESH })],
      [FY]: [ok({ data: { items: [] }, asOf: FRESH })],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Deliveries' });
    const list = await screen.findByRole('list', { name: 'Invoices' });
    const cards = within(list)
      .getAllByRole('listitem')
      .filter((li) => li.classList.contains('dlv-card'));
    expect(cards.map((c) => c.querySelector('.badge')?.textContent)).toEqual([
      'Invoiced',
      'Dispatched',
      'Out for delivery',
      'Delivered',
    ]);
    expect(cards[1]).toHaveTextContent('LR GJ01-004417 · LR date 18-11-2026');
    expect(cards[3]).toHaveTextContent('LR date 28-10-2026 · Delivered on 30-10-2026');
    expect(
      within(list)
        .getAllByRole('listitem', { hidden: true })
        .filter((li) => li.classList.contains('dlv-month'))
        .map((m) => m.textContent),
    ).toEqual(['November 2026', 'October 2026']);
    expect(
      screen.getByText('Shows what has already happened to each invoice.'),
    ).toBeInTheDocument();
    // No promise words anywhere on the page.
    expect(document.body.textContent).not.toMatch(
      /expected|estimat|arriv|\bETA\b|will be|promise/i,
    );
    expect(JSON.stringify(items)).not.toMatch(NO_PROMISE_KEYS);

    await userEvent.setup().click(screen.getByRole('button', { name: 'This financial year' }));
    expect(await screen.findByText('No invoices in this period')).toBeInTheDocument();
  });

  it('periods never start before 1-Apr-2026', () => {
    expect(periodRange('30', NOW)).toEqual({ from: '2026-10-22', to: '2026-11-20' });
    expect(periodRange('90', NOW)).toEqual({ from: '2026-08-23', to: '2026-11-20' });
    expect(periodRange('90', new Date('2026-05-01T06:00:00Z'))).toEqual({
      from: '2026-04-01',
      to: '2026-05-01',
    });
    expect(periodRange('fy', NOW)).toEqual({ from: '2026-04-01', to: '2026-11-20' });
  });
});
