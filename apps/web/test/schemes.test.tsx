// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, NotificationLink } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { hrefOf } from '../src/account/Notifications';
import { resetPopupGate } from '../src/schemes/Schemes';
import { usage } from '../src/usage';
import { FIRM_A, PID, apiError, catProduct, fakeApi, me, ok } from './helpers/fake-api';

// GroNext Schemes on the web (owner 04-12-2026). Every code, name and figure is synthetic.

const AS_OF = '2026-12-04T06:00:00.000Z';
const progress = (o: Record<string, unknown> = {}) => ({
  units: 14,
  value: 812000,
  blocksDone: 2,
  blocksWaitingChoice: 1,
  currentSlab: 1,
  fraction: 0.3333,
  nextGapUnits: 4,
  nextGapValue: null,
  gapText: 'Add 4 more for 1 free',
  earnedAmount: 12000,
  onHoldAmount: 0,
  adjustedAmount: 0,
  rewardChoice: null,
  rewardText: 'Reward: to be confirmed by GroNext team',
  settled: false,
  updatedAt: AS_OF,
  ...o,
});
const scheme = (code: string, o: Record<string, unknown> = {}) => ({
  code,
  title: `Scheme ${code}`,
  kind: 'buy_x_get_y',
  status: 'active',
  brand: null,
  category: 'CE',
  validFrom: '2026-11-19',
  validTo: '2026-12-19',
  daysLeft: 15,
  headline: 'Buy 6, get 1 free',
  progress: progress(),
  ...o,
});
const list = (schemes: unknown[]) => ok({ data: { schemes }, asOf: AS_OF });
const detail = (code: string, o: Record<string, unknown> = {}) =>
  ok({
    data: {
      ...scheme(code),
      terms: ['Counts by order date', 'Returns in the period are taken off'],
      letterUrl: null,
      limit: { scope: 'per_partner', units: 3, counts: 'orders' },
      slabs: [
        {
          label: 'Buy 6, get 1 free',
          reward: '1 free 32" TV or ₹12,000 credit note',
          fromUnits: null,
          toUnits: null,
          fromValue: null,
          supportPerUnit: null,
          blockSize: 6,
          freeUnits: 1,
          freeItemName: '32" TV',
          rewardText: null,
          reached: false,
        },
      ],
      lines: [
        {
          date: '2026-12-02',
          doc: 'IN 20088',
          units: 3,
          effect: 'counted',
          effectLabel: 'Counted',
          amount: null,
        },
        {
          date: '2026-12-02',
          doc: 'GR 3012',
          units: 1,
          effect: 'returned',
          effectLabel: 'Returned',
          amount: null,
        },
        {
          date: '2026-12-01',
          doc: 'Period close',
          units: 0,
          effect: 'earned',
          effectLabel: 'Earned',
          amount: 12000,
        },
        {
          date: '2026-12-03',
          doc: 'CN 77',
          units: 0,
          effect: 'adjusted',
          effectLabel: 'Adjusted for return',
          amount: 4000,
        },
        {
          date: '2026-12-03',
          doc: 'IN 20090',
          units: 1,
          effect: 'free_piece',
          effectLabel: 'Free piece',
          amount: null,
        },
      ],
      items: {
        total: 1,
        page: 1,
        pageSize: 24,
        items: [
          {
            productId: PID(5),
            code: 'I0005513',
            name: 'Synth TV 32',
            brand: 'Synthobrand',
            model: 'M-1',
          },
        ],
      },
      ...o,
    },
    asOf: AS_OF,
  });
const popup = (id = 'SCH-A~m1') =>
  ok({
    data: {
      popup: {
        id,
        kind: 'milestone',
        schemeCode: 'SCH-A',
        schemeTitle: 'Scheme SCH-A',
        title: 'Reward reached',
        body: 'Scheme SCH-A. Reward: to be confirmed by GroNext team.',
        link: { page: 'scheme', code: 'SCH-A' },
      },
    },
    asOf: AS_OF,
  });
const noPopup = ok({ data: { popup: null }, asOf: AS_OF });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
  resetPopupGate();
  f.api({ 'GET /schemes/popups': [noPopup] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const owner = (o: Partial<Me> = {}): Me =>
  me({ features: { deliveries: false, messages: false, ordering: true }, ...o });
async function open(hash: string, m: Me = owner()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('Home: Schemes for you', () => {
  it('shows the three closest, each opening its scheme, with the bar and the next step', async () => {
    f.api({
      'GET /schemes?tab=active': [list(['A', 'B', 'C', 'D'].map((c) => scheme(`SCH-${c}`)))],
    });
    await open('');
    const home = await screen.findByRole('region', { name: 'Schemes for you' });
    const links = within(home).getAllByRole('link', { name: /Scheme SCH-/ });
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '#scheme/SCH-A');
    expect(within(home).getAllByRole('progressbar')[0]).toHaveAttribute('aria-valuenow', '33');
    expect(within(home).getAllByText('Add 4 more for 1 free')).toHaveLength(3);
    expect(within(home).getByRole('link', { name: /See all/ })).toHaveAttribute('href', '#schemes');
  });

  it('nothing for an empty list, and no call at all for a role without prices', async () => {
    f.api({ 'GET /schemes?tab=active': [list([])] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/schemes?tab=active')).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Schemes for you' })).toBeNull();
    cleanup();
    await open('', owner({ role: 'viewer', firms: [{ ...FIRM_A, role: 'viewer' }] }));
    await screen.findByRole('banner');
    expect(f.sent('GET', '/schemes?tab=active')).toHaveLength(1); // still only the first run's
    expect(f.sent('GET', '/schemes/popups')).toHaveLength(1);
  });
});

describe('You > Schemes', () => {
  it('lists the active ones, then the Ended tab; a paused one has a pill and no bar', async () => {
    f.api({
      'GET /schemes?tab=active': [
        list([
          scheme('SCH-A'),
          scheme('SCH-P', {
            status: 'paused',
            daysLeft: 10,
            progress: progress({ fraction: null, gapText: null }),
          }),
        ]),
      ],
      'GET /schemes?tab=ended': [
        list([scheme('SCH-E', { status: 'ended', daysLeft: null, validTo: '2026-11-30' })]),
      ],
    });
    const user = await open('#schemes');
    expect(await screen.findByRole('heading', { level: 1, name: 'Schemes' })).toBeVisible();
    const paused = await screen.findByRole('link', { name: /SCH-P/ });
    expect(within(paused).getByText('Paused')).toBeVisible();
    expect(within(paused).queryByRole('progressbar')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ended' }));
    const ended = await screen.findByRole('link', { name: /SCH-E/ });
    expect(within(ended).getByText('Ended 30-11-2026')).toBeVisible();
  });

  it('empty, error with Try again, and stale have their own words', async () => {
    f.api({ 'GET /schemes?tab=active': [list([])] });
    await open('#schemes');
    expect(await screen.findByText(/No schemes for you right now/)).toBeVisible();
    cleanup();
    f.api({ 'GET /schemes?tab=active': [apiError(500, 'internal'), list([scheme('SCH-A')])] });
    const user = await open('#schemes');
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /SCH-A/ })).toBeVisible();
    cleanup();
    f.api({
      'GET /schemes?tab=active': [
        { status: 503, body: { error: { code: 'data_stale', message: 'x', requestId: 'r' } } },
      ],
    });
    await open('#schemes');
    expect(await screen.findByText(/Scheme figures are being updated/)).toBeVisible();
  });

  it('a role without prices opens Home from #schemes and has no Schemes row', async () => {
    const viewer = owner({ role: 'viewer', firms: [{ ...FIRM_A, role: 'viewer' }] });
    await open('#schemes', viewer);
    expect(window.location.hash).toBe('#schemes');
    expect(screen.queryByRole('heading', { level: 1, name: 'Schemes' })).toBeNull();
    expect(f.sent('GET', '/schemes?tab=active')).toHaveLength(0);
  });
});

describe('a scheme', () => {
  it('shows progress, what to buy (each a product page), rewards, terms and the full tracking table', async () => {
    f.api({ 'GET /schemes/SCH-A?page=1&pageSize=24': [detail('SCH-A')] });
    await open('#scheme/SCH-A');
    expect(await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-A' })).toBeVisible();
    expect(screen.getByText('Add 4 more for 1 free')).toBeVisible();
    expect(screen.getByText('Reward: to be confirmed by GroNext team')).toBeVisible();
    expect(screen.getByText(/15 days left/)).toBeVisible();
    expect(screen.getByText(/Limit per store: up to 3/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Synth TV 32/ })).toHaveAttribute(
      'href',
      `#product/${PID(5)}`,
    );
    expect(screen.getByText('1 free 32" TV or ₹12,000 credit note')).toBeVisible();
    expect(screen.getByText('Returns in the period are taken off')).toBeVisible();
    const table = screen.getByRole('table', { name: 'Scheme tracking' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      '02-12-2026, IN 20088, Counted, +3 units',
      '02-12-2026, GR 3012, Returned, -1 unit',
      '01-12-2026, Period close, Earned, ₹12,000',
      '03-12-2026, CN 77, Adjusted for return, ₹4,000',
      '03-12-2026, IN 20090, Free piece, +1 unit',
    ]);
    expect(f.sent('GET', '/schemes/SCH-A?page=1&pageSize=24')).toHaveLength(1);
  });

  it('partner words only: no NLC, stock, credit limit, firm or portal', async () => {
    f.api({
      'GET /schemes/SCH-S?page=1&pageSize=24': [
        detail('SCH-S', {
          kind: 'price_support',
          headline: 'Special support ₹1,000 / unit',
          progress: progress({ fraction: null, gapText: null, rewardText: null, earnedAmount: 0 }),
        }),
      ],
    });
    await open('#scheme/SCH-S');
    await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-S' });
    expect(screen.getByText('Special support ₹1,000 / unit')).toBeVisible();
    const text = screen.getByRole('main').textContent ?? '';
    expect(text).not.toMatch(/\bnlc\b|\bstock\b|credit limit|\bfirm\b|portal/i);
  });

  it('an unknown or gone scheme says so', async () => {
    f.api({ 'GET /schemes/SCH-X?page=1&pageSize=24': [apiError(404, 'not_found')] });
    await open('#scheme/SCH-X');
    expect(await screen.findByText('This scheme is no longer available.')).toBeVisible();
    cleanup();
    f.api({
      'GET /schemes/SCH-A?page=1&pageSize=24': [detail('SCH-A')],
      'POST /events': [{ status: 204 }],
    });
    await open('#scheme/SCH-A');
    await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-A' });
  });
});

describe('usage events (owner 04-12-2026)', () => {
  it('a scheme page shown is a scheme_view with its code, once; the list is a scheme_progress_view', async () => {
    f.api({
      'GET /schemes/SCH-A?page=1&pageSize=24': [detail('SCH-A')],
      'GET /schemes?tab=active': [list([scheme('SCH-A')])],
      'POST /events': [{ status: 204 }],
    });
    await open('#schemes');
    await screen.findByRole('link', { name: /SCH-A/ });
    window.location.hash = '#scheme/SCH-A';
    await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-A' });
    await usage.flush();
    const sent = f
      .sent('POST', '/events')
      .flatMap((c) => (c.body as { events: { kind: string; subjectId?: string }[] }).events);
    expect(sent.filter((e) => e.kind === 'scheme_view')).toEqual([
      expect.objectContaining({ kind: 'scheme_view', subjectId: 'SCH-A' }),
    ]);
    expect(sent.filter((e) => e.kind === 'scheme_progress_view')).toHaveLength(1);
  });
});

describe('the product page and the cart', () => {
  it('a product in a scheme shows the line under the price and links to the scheme', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      [`GET /schemes/for-item/${PID(1)}`]: [
        ok({
          data: {
            schemes: [
              {
                code: 'SCH-A',
                title: 'Scheme SCH-A',
                kind: 'buy_x_get_y',
                headline: 'Buy 6, get 1 free',
                chipText: 'Add 4 more for 1 free',
                fraction: 0.3333,
                daysLeft: 15,
              },
            ],
          },
          asOf: AS_OF,
        }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const chip = await screen.findByRole('link', { name: /Scheme: Add 4 more for 1 free/ });
    expect(chip).toHaveAttribute('href', '#scheme/SCH-A');
    expect(within(chip).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
  });

  it('the cart banner shows the hint for the stored cart, over Proceed to order', async () => {
    const line = {
      id: '6f000000-0000-4000-8000-000000000001',
      product: {
        id: PID(1),
        name: 'Nimbus Book 1',
        brand: 'Nimbus',
        model: 'NB-1',
        category: 'IT',
        photo: null,
      },
      units: 2,
      unitPriceInclGst: '53245.00',
      lineTotalInclGst: '106490.00',
      priceWas: null,
      bundle: null,
      problem: null,
    };
    f.api({
      'GET /cart': [
        ok({
          data: { lines: [line], units: 2, totalInclGst: '106490.00', ready: true, saved: [] },
          asOf: AS_OF,
        }),
      ],
      'POST /schemes/cart-hint': [
        ok({
          data: {
            hints: [
              {
                schemeCode: 'SCH-A',
                title: 'Scheme SCH-A',
                kind: 'buy_x_get_y',
                text: 'Add 4 more for 1 free',
                earnsNow: null,
                fraction: 0.3333,
                gapUnits: 4,
                gapValue: null,
                cartUnits: 2,
              },
            ],
          },
          asOf: AS_OF,
        }),
      ],
    });
    await open('#cart');
    const total = await screen.findByRole('complementary', { name: 'Cart total' });
    const banner = await within(total).findByRole('link', { name: /Add 4 more for 1 free/ });
    expect(banner).toHaveAttribute('href', '#scheme/SCH-A');
    expect(f.sent('POST', '/schemes/cart-hint')[0]?.body).toEqual({});
  });

  it('a failed hint shows no banner and no error', async () => {
    const line = {
      id: '6f000000-0000-4000-8000-000000000001',
      product: {
        id: PID(1),
        name: 'Nimbus Book 1',
        brand: 'Nimbus',
        model: 'NB-1',
        category: 'IT',
        photo: null,
      },
      units: 1,
      unitPriceInclGst: '1.00',
      lineTotalInclGst: '1.00',
      priceWas: null,
      bundle: null,
      problem: null,
    };
    f.api({
      'GET /cart': [
        ok({
          data: { lines: [line], units: 1, totalInclGst: '1.00', ready: true, saved: [] },
          asOf: AS_OF,
        }),
      ],
      'POST /schemes/cart-hint': [apiError(500, 'internal')],
    });
    await open('#cart');
    const total = await screen.findByRole('complementary', { name: 'Cart total' });
    await waitFor(() => expect(f.sent('POST', '/schemes/cart-hint')).toHaveLength(1));
    expect(within(total).queryByRole('alert')).toBeNull();
    expect(within(total).queryByText(/more for/)).toBeNull();
  });
});

describe('the pop-up', () => {
  it('shows once on open, marks it seen on Not now and never asks again in this open', async () => {
    f.api({
      'GET /schemes/popups': [popup()],
      'POST /schemes/popups/SCH-A~m1/seen': [{ status: 204 }],
    });
    const user = await open('');
    const dialog = await screen.findByRole('dialog', { name: 'Reward reached' });
    expect(within(dialog).getByText(/Reward: to be confirmed by GroNext team/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(f.sent('POST', '/schemes/popups/SCH-A~m1/seen')).toHaveLength(1);
    // more pages in the same open never ask again (one pop-up per app open)
    window.location.hash = '#schemes';
    await screen.findByRole('heading', { level: 1, name: 'Schemes' });
    expect(f.sent('GET', '/schemes/popups')).toHaveLength(1);
  });

  it('See scheme marks it seen and opens the scheme; Escape also dismisses', async () => {
    f.api({
      'GET /schemes/popups': [popup('SCH-A~e20261206')],
      'POST /schemes/popups/SCH-A~e20261206/seen': [{ status: 204 }],
      'GET /schemes/SCH-A?page=1&pageSize=24': [detail('SCH-A')],
    });
    const user = await open('');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('link', { name: 'See scheme' }));
    await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-A' });
    expect(window.location.hash).toBe('#scheme/SCH-A');
    expect(f.sent('POST', '/schemes/popups/SCH-A~e20261206/seen')).toHaveLength(1);
    cleanup();
    resetPopupGate();
    f.api({
      'GET /schemes/popups': [popup('SCH-A~m2')],
      'POST /schemes/popups/SCH-A~m2/seen': [{ status: 204 }],
    });
    const u2 = await open('');
    await screen.findByRole('dialog');
    await u2.keyboard('{Escape}');
    await waitFor(() => expect(f.sent('POST', '/schemes/popups/SCH-A~m2/seen')).toHaveLength(1));
  });

  it('no pop-up call for a role without prices; a failed call shows nothing', async () => {
    await open('', owner({ role: 'viewer', firms: [{ ...FIRM_A, role: 'viewer' }] }));
    expect(f.sent('GET', '/schemes/popups')).toHaveLength(0);
    cleanup();
    resetPopupGate();
    f.api({ 'GET /schemes/popups': [apiError(500, 'internal')] });
    await open('');
    await waitFor(() => expect(f.sent('GET', '/schemes/popups')).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('notices open their page (scheme and broadcast kinds)', () => {
  it('the links of a notice are hashes the shell opens', () => {
    const id = '6f000000-0000-4000-8000-000000000001';
    const to = (l: NotificationLink) => hrefOf(l);
    expect(to({ page: 'home' })).toBe('#home');
    expect(to({ page: 'product', id })).toBe(`#product/${id}`);
    expect(to({ page: 'brand', slug: 'hp' })).toBe('#brand/hp');
    expect(to({ page: 'scheme', code: 'SCH-A' })).toBe('#scheme/SCH-A');
    expect(to({ page: 'letter', id })).toBe(`#letter/${id}`);
  });

  it('a scheme notice opens the scheme page; a home notice opens Home; a role without prices lands on Home', async () => {
    const id = '5e000000-0000-4000-8000-000000000001';
    const n = (link: unknown, kind = 'scheme') => ({
      id,
      kind,
      title: 'Reward reached',
      body: 'Scheme SCH-A',
      at: '2026-12-04T05:00:00.000Z',
      read: false,
      link,
    });
    f.api({
      'GET /notifications': [
        ok({ data: { items: [n({ page: 'scheme', code: 'SCH-A' })], unread: 1 }, asOf: AS_OF }),
      ],
      'POST /notifications/read': [ok({ data: { unread: 0 } })],
      'GET /schemes/SCH-A?page=1&pageSize=24': [detail('SCH-A')],
    });
    const user = await open('#notifications');
    await user.click(await screen.findByRole('link', { name: /Reward reached/ }));
    await waitFor(() => expect(window.location.hash).toBe('#scheme/SCH-A'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Scheme SCH-A' })).toBeVisible();
    cleanup();
    await open('#scheme/SCH-A', owner({ role: 'viewer', firms: [{ ...FIRM_A, role: 'viewer' }] }));
    expect(screen.queryByRole('heading', { level: 1, name: 'Scheme SCH-A' })).toBeNull();
  });
});
