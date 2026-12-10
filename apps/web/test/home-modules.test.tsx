// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { Me, Role } from '@mygronext/shared';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  catHome,
  catList,
  fakeApi,
  me,
  offerCard,
  ok,
  plainCard,
  type Reply,
} from './helpers/fake-api';
import '../src/styles/tokens.css';
import '../src/styles/base.css';

// The Home modules and the Account page (design 22-11-2026, decision 90).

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

const ROLES: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const ledgerCalls = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([u]) => String(u))
    .filter((u) => u.includes('/ledger'));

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

const region = (name: string) => screen.getByRole('region', { name });

describe('home modules', () => {
  it('home is shop first: the rails, then one compact account card (Ruling 127)', async () => {
    await openAs('owner', { 'GET /catalogue/home': [catHome({ offers: [offerCard(1)] })] });
    const acct = await screen.findByRole('region', { name: 'Your account' });
    await screen.findByRole('region', { name: 'Shop by category' });
    const order = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    // Ruling 344: no brand offer rail on Home, even with live offers. Review P1 points 7, 8:
    // Buy again first, then the categories and new launches; no documents modules
    expect(order.slice(0, 4)).toEqual([
      'Buy again',
      'Shop by category',
      'New launches',
      'Your account',
    ]);
    expect(screen.queryByRole('region', { name: 'Your documents this month' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Recent documents' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Open bills' })).toBeNull();
    expect(acct).toHaveTextContent('₹85,000.00 Dr');
    expect(acct).toHaveTextContent('Overdue₹80,000.00');
    // the band, its ageing bar and its four number cards are on Outstanding, not Home
    expect(screen.queryByRole('region', { name: 'Ageing of what is owed' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'At a glance' })).toBeNull();
    expect(screen.queryByText('Last payment')).toBeNull();
    expect(screen.queryByText('Cheques in hand')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Quick actions' })).toBeNull();
  });

  it('Ruling 433 (point 77): a category card is a 2 x 2 grid of its four biggest types with a photo, else one large photo', async () => {
    const ph = (n: number) => ({ id: `9c000000-0000-4000-8000-${String(n).padStart(12, '0')}` });
    const g = (slug: string, count: number, n: number | null) => ({
      slug,
      name: slug[0]!.toUpperCase() + slug.slice(1),
      count,
      photo: n === null ? null : ph(n),
    });
    await openAs('owner', {
      'GET /catalogue/home': [
        catHome({
          categories: [
            {
              code: 'IT',
              name: 'IT',
              groups: [
                g('laptop', 46, 1),
                g('printer', 30, null),
                g('monitor', 9, 2),
                g('desktop', 9, 3),
                g('server', 2, 4),
                g('mouse', 1, 5),
              ],
            },
            {
              code: 'SDA',
              name: 'Small domestic appliances',
              groups: [g('fan', 9, 6), g('iron', 3, null)],
            },
          ],
        }),
      ],
      'GET /catalogue/products': [catList([plainCard(1)])],
    });
    const cats = await screen.findByRole('region', { name: 'Shop by category' });
    const [it, sda] = [...cats.querySelectorAll('.sc-cards > li')];
    // most models first, ties A to Z; a type without a photo is passed over
    expect([...it!.querySelectorAll('.sc-grid .sc-label')].map((l) => l.textContent)).toEqual([
      'Laptop',
      'Desktop',
      'Monitor',
      'Server',
    ]);
    expect(it!.querySelector('.sc-grid a')?.getAttribute('href')).toBe(
      '#products?category=IT&group=laptop',
    );
    expect(it!.querySelectorAll('.sc-grid img')).toHaveLength(4);
    // fewer than four with a photo: one large photo
    expect(sda!.querySelector('.sc-grid')).toBeNull();
    expect(sda!.querySelector('.sc-lead img')?.getAttribute('src')).toContain(ph(6).id);
    // the phone: the first six types of all, then See all
    expect([...cats.querySelectorAll('.sc-tiles .sc-label')].map((l) => l.textContent)).toEqual([
      'Laptop',
      'Printer',
      'Desktop',
      'Fan',
      'Monitor',
      'Iron',
    ]);
    expect(cats.querySelector('.sc-tiles-all')?.getAttribute('href')).toBe('#shop');
  });

  it('review P1 14-16: one light category tile (one a group), white brand tiles lower down, no lead tiles, status edges', async () => {
    const cooler = { slug: 'cooler', name: 'Cooler', count: 6, photo: null };
    await openAs('owner', {
      'GET /catalogue/home': [
        catHome({
          categories: [
            {
              code: 'IT',
              name: 'IT',
              groups: [{ slug: 'laptop', name: 'Laptop', count: 42, photo: null }],
            },
            { code: 'CE', name: 'CE', groups: [cooler] },
            { code: 'SDA', name: 'SDA', groups: [cooler] },
          ],
          bundles: [plainCard(5)],
        }),
      ],
      'GET /catalogue/products': [catList([plainCard(1)])],
    });
    const cats = await screen.findByRole('region', { name: 'Shop by category' });
    // Ruling 433 (point 77): the phone's tiles, one a group (Cooler under CE and SDA is one)
    const tiles = [...cats.querySelectorAll('.sc-tiles > li')];
    expect(tiles.map((t) => t.textContent)).toEqual(['Laptop', 'Cooler']);
    // the computer's cards: one per category, its title, no photo: the category's icon
    const cards = [...cats.querySelectorAll('.sc-cards > li')];
    expect(cards.map((c) => c.querySelector('h3')?.textContent)).toEqual(['IT', 'CE', 'SDA']);
    // Fable check 2: three categories share the whole row
    expect(cats.querySelector('.sc-cards')).toHaveClass('n-3');
    expect(cards[0]?.querySelector('.sc-lead .ph-glyph')).not.toBeNull();
    expect(cards[0]?.querySelector('.sc-all')?.getAttribute('href')).toBe('#shop/IT');
    // no dark or tinted look, no inline colours
    expect(cats.querySelector('.is-dark, .is-light, [style]')).toBeNull();
    const brands = await screen.findByRole('region', { name: 'Shop by brand' });
    const order = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    // lower on Home: after the rails, just before the account card
    expect(order.indexOf('Shop by brand')).toBeGreaterThan(order.indexOf('Bundles'));
    expect(order.indexOf('Your account')).toBe(order.indexOf('Shop by brand') + 1);
    expect(
      within(brands)
        .getAllByRole('link')
        .filter((a) => a.getAttribute('href')?.startsWith('#brand/'))
        .map((a) => [a.getAttribute('href'), a.querySelector('.cg-name')?.textContent]),
    ).toEqual([
      ['#brand/nimbus', 'Nimbus'],
      ['#brand/orbit', 'Orbit'],
    ]);
    // white tiles, the name under each, one size; no dark tile or inline colour
    expect(brands.querySelector('ul.cg-shop')).not.toBeNull();
    expect(within(brands).getAllByRole('listitem')).toHaveLength(2);
    expect(brands.querySelector('[style]')).toBeNull();
    // no rail lead tile: the rail holds product cards only
    const bundles = region('Bundles');
    expect(bundles.querySelector('.ht-lead')).toBeNull();
    expect(within(bundles).getAllByRole('listitem')).toHaveLength(1);
    // Your account: overdue, so a red status edge; its open bills carry their status edge
    expect(region('Your account')).toHaveClass('is-bad');
    expect(
      (await screen.findByRole('region', { name: 'Oldest open bills' })).querySelector(
        '.due-card.is-overdue',
      ),
    ).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/buy for|%/i);
  });

  it('owner 24-11: Shop by brand lists every brand A to Z, no cap, whatever the counts', async () => {
    const names = 'Zeta Kappa Alpha Omega Delta Beta Mu Nu Xi Pi Rho Sigma Tau Eta'.split(' ');
    await openAs('owner', {
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products': [
        catList([plainCard(1)], {
          facets: {
            brands: names.map((n, i) => ({ slug: n.toLowerCase(), name: n, count: 100 - i * 7 })),
          },
        }),
      ],
    });
    const brands = await screen.findByRole('region', { name: 'Shop by brand' });
    const shown = [...brands.querySelectorAll('.cg-shop a')].map(
      (a) => a.querySelector('.cg-name')?.textContent,
    );
    expect(shown).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(shown).toHaveLength(14);
  });

  it('owner 10-12-2026: Shop by brand "See all" opens #brands: every brand A to Z, a tile opens the store', async () => {
    const names = 'Zeta Kappa Alpha Omega'.split(' ');
    const reply = {
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products': [
        catList([plainCard(1)], {
          facets: {
            brands: names.map((n, i) => ({ slug: n.toLowerCase(), name: n, count: 9 - i })),
          },
        }),
      ],
    };
    await openAs('owner', reply);
    const rail = await screen.findByRole('region', { name: 'Shop by brand' });
    expect(within(rail).getByRole('link', { name: 'See all' })).toHaveAttribute('href', '#brands');
    window.location.hash = '#brands';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(
      await screen.findByRole('heading', { name: 'Shop by brand', level: 1 }),
    ).toBeInTheDocument();
    const tiles = [...document.querySelectorAll('.page .cg-shop a')];
    expect(tiles.map((a) => a.querySelector('.cg-name')?.textContent)).toEqual([
      'Alpha',
      'Kappa',
      'Omega',
      'Zeta',
    ]);
    expect(tiles[0]).toHaveAttribute('href', '#brand/alpha');
    expect(document.title).toBe('Shop by brand | myGroNext');
  });

  it('with no catalogue data the account card is the first module', async () => {
    await openAs('viewer', {
      'GET /catalogue/home': [
        catHome({ categories: [], newLaunches: [], boughtBefore: [], offers: [], bundles: [] }),
      ],
    });
    await screen.findByRole('region', { name: 'Your account' });
    await waitFor(() => expect(f.sent('GET', '/catalogue/home')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Your account');
    expect(document.body.textContent).not.toMatch(/coming soon|soon/i);
  });

  it('outstanding carries the money band: ageing bar and the three cards', async () => {
    await openAs('owner', {}, '#outstanding');
    const money = await screen.findByRole('region', { name: 'Total Receivable' });
    const ageing = await within(money).findByRole('region', { name: 'Ageing of what is owed' });
    // every bucket is labelled with its amount, never colour alone
    expect(ageing).toHaveTextContent('Not due₹20,001');
    expect(ageing).toHaveTextContent('1–30 days₹80,000');
    const cards = within(within(money).getByRole('list', { name: 'At a glance' })).getAllByRole(
      'listitem',
    );
    expect(cards.map((c) => c.querySelector('.sum-title')?.textContent)).toEqual([
      'Overdue',
      'Due in 7 days',
      'Cheques in hand',
    ]);
    expect(cards[0]).toHaveTextContent('oldest 18 days');
    expect(cards[1]).toHaveTextContent('1 bill, next 25-11');
    expect(cards[2]).toHaveTextContent('1');
  });

  it('Ruling 399: every role sees three cards on Outstanding: no Last payment, no ledger call', async () => {
    for (const role of ROLES) {
      await openAs(role, {}, '#outstanding');
      const money = await screen.findByRole('region', { name: 'Total Receivable' });
      const cards = within(within(money).getByRole('list', { name: 'At a glance' })).getAllByRole(
        'listitem',
      );
      expect(
        cards.map((c) => c.querySelector('.sum-title')?.textContent),
        role,
      ).toEqual(['Overdue', 'Due in 7 days', 'Cheques in hand']);
      expect(document.body.textContent, role).not.toMatch(/ledger|statement|Last payment/i);
      expect(document.querySelector('a[href="#ledger"]'), role).toBeNull();
      expect(ledgerCalls(), role).toEqual([]);
      cleanup();
    }
  });

  it('review P1 point 7: the account card holds the three oldest owed bills, overdue first', async () => {
    await openAs('owner');
    const acct = await screen.findByRole('region', { name: 'Your account' });
    const due = within(acct).getByRole('region', { name: 'Oldest open bills' });
    const cards = await within(due).findAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent('IN 1234');
    expect(cards[0]).toHaveTextContent('₹30,000.00');
    expect(cards[0]).toHaveTextContent('Overdue 18 d');
    expect(cards[2]).toHaveTextContent('Due in 5 d');
    // the figures are the API's, split as Outstanding (Ruling 431(k)): no new sum
    expect(acct).toHaveTextContent('₹85,000.00 Dr');
    expect(acct).toHaveTextContent('Overdue₹80,000.00');
    // one link to Outstanding: "Show all N" when there are more than three
    expect(within(acct).getByRole('link', { name: 'Show all 5 open items' })).toHaveAttribute(
      'href',
      '#outstanding',
    );
    expect(within(acct).queryByRole('link', { name: 'View outstanding' })).toBeNull();
    // one shape for every row: the date on each
    for (const c of cards) expect(c.textContent).toMatch(/(due|before) \d{2}-\d{2}-\d{4}/);
    // the cheque is not a bill: it never shows as due
    expect(due).not.toHaveTextContent('004512');
  });

  it('review P1 point 7: no documents modules on Home, for any role, and no ledger anywhere', async () => {
    for (const role of ROLES) {
      await openAs(role);
      await screen.findByRole('region', { name: 'Your account' });
      expect(screen.queryByRole('region', { name: 'Your documents this month' }), role).toBeNull();
      expect(screen.queryByRole('region', { name: 'Recent documents' }), role).toBeNull();
      expect(f.sent('GET', MONTH), role).toHaveLength(0);
      expect(f.sent('GET', DOCS_FY), role).toHaveLength(0);
      expect(screen.queryByText('Last payment'), role).toBeNull();
      expect(screen.queryByRole('link', { name: /statement|ledger/i }), role).toBeNull();
      expect(document.querySelector('a[href="#ledger"]'), role).toBeNull();
      expect(document.body.textContent, role).not.toMatch(/ledger/i);
      expect(ledgerCalls(), role).toEqual([]);
      cleanup();
    }
  });

  it('the help card calls, and nothing offers ordering, paying or stock', async () => {
    await openAs('owner');
    await screen.findByRole('region', { name: 'Oldest open bills' });
    const help = screen.getByRole('complementary', { name: 'GroNext team' });
    expect(
      within(help)
        .getByRole('link', { name: /Need help\?/ })
        .getAttribute('href'),
    ).toMatch(/^tel:/);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(
      /credit limit|stock|availab|deliver|pay now|order|whatsapp|coming soon/i,
    );
    expect(document.querySelector('a[href*="wa.me"], a[href*="whatsapp"]')).toBeNull();
  });

  it('no offers rail without server slides', async () => {
    await openAs('owner');
    await screen.findByRole('region', { name: 'Oldest open bills' });
    expect(screen.queryByRole('region', { name: 'From GroNext' })).toBeNull();
  });
});

describe('account page', () => {
  it('greets the person and shows payments (cheques in hand), devices and help', async () => {
    await openAs('owner', { 'GET /me/devices': [ok({ devices: [] })] }, '#account');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/^Hello, /);
    const pay = await screen.findByRole('region', { name: 'Your payments' });
    await waitFor(() => expect(pay).toHaveTextContent('No. 004512, 22-11-2026'));
    expect(await screen.findByRole('heading', { name: 'Your devices' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Help' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/credit limit|pay now|order/i);
  });

  it('Ruling 399: no role sees ledger figures, receipts or Statements on the account page', async () => {
    for (const role of ROLES) {
      await openAs(role, { 'GET /me/devices': [ok({ devices: [] })] }, '#account');
      await screen.findByRole('heading', { level: 1 });
      await waitFor(() => expect(region('Your payments')).toHaveTextContent('No. 004512'));
      expect(screen.queryByRole('region', { name: 'This financial year' }), role).toBeNull();
      expect(screen.queryByText('Recent receipts'), role).toBeNull();
      expect(screen.queryByRole('link', { name: /Statements|ledger/i }), role).toBeNull();
      expect(document.body.textContent, role).not.toMatch(/ledger|statement|RCT 2628017/i);
      expect(ledgerCalls(), role).toEqual([]);
      cleanup();
    }
  });

  it('#devices opens the account page at the devices section', async () => {
    await openAs('owner', { 'GET /me/devices': [ok({ devices: [] })] }, '#devices');
    expect(await screen.findByRole('heading', { name: 'Your devices' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'You' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('home open bills open their document (Ruling 385)', () => {
  const found = (over: Record<string, unknown> = {}) =>
    ok({
      data: {
        items: [
          {
            id: '5f1e2d3c-4b5a-4968-8776-000000000901',
            code: 'IN',
            number: '1234',
            date: '2026-10-03',
            dueOn: '2026-11-02',
            total: '50000.00',
            cancelled: false,
            status: 'overdue',
            pdf: true,
            ...over,
          },
        ],
        nextCursor: null,
      },
      asOf: FRESH,
    });

  it('an open bill opens the invoice; Back returns to Home', async () => {
    const user = userEvent.setup();
    await openAs('owner', { 'GET /documents?type=IN&q=1234': [found()] });
    await user.click(await screen.findByRole('button', { name: 'Open IN 1234' }));
    expect(await screen.findByText('Invoice no. 1234')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Oldest open bills' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Home$/ }));
    expect(await screen.findByRole('region', { name: 'Oldest open bills' })).toBeInTheDocument();
  });

  it("a viewer's open bills stay links to Outstanding", async () => {
    await openAs('viewer');
    const due = await screen.findByRole('region', { name: 'Oldest open bills' });
    await within(due).findAllByRole('listitem');
    expect(within(due).queryByRole('button', { name: /^Open / })).toBeNull();
  });
});
