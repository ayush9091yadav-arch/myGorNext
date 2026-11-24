// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_CATALOGUE_WORDS, BANNED_OFFER_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  OID,
  apiError,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  offerCard,
  ok,
  plainCard,
} from './helpers/fake-api';

// Ruling 342: the product list's filters; Ruling 343: the offer badge; Ruling 344: product page offers.
const NOW = new Date('2026-11-20T06:00:00.000Z'); // 11:30 IST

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

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const facets = {
  brands: [
    { slug: 'nimbus', name: 'Nimbus', count: 20 },
    { slug: 'orbit', name: 'Orbit', count: 5 },
  ],
  categories: [
    { code: 'IT', count: 25 },
    { code: 'CE', count: 4 },
  ],
  groups: [
    { slug: 'laptops', name: 'Laptops', count: 25 },
    { slug: 'aio', name: 'Aio', count: 6 },
  ],
};
// total 25: a list of 4 or fewer shows no side panel (Ruling 386).
const panel = async () => within(await screen.findByRole('region', { name: 'Filters' }));
const hashAfter = async (want: string) => waitFor(() => expect(window.location.hash).toBe(want));

describe('product list filters (Ruling 342)', () => {
  // jsdom applies the stylesheet but not its computer-width media query: show the side panel
  // as a computer would.
  beforeEach(() => {
    const st = document.createElement('style');
    st.id = 'wide';
    st.textContent = '.plist-aside { display: block !important; }';
    document.head.appendChild(st);
  });
  afterEach(() => document.getElementById('wide')?.remove());
  it('the side panel: item group, brand, price for price roles, show only; each opens the list', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&brand=orbit`]: [catList([card(2)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&brand=nimbus%2Corbit`]: [catList([card(3)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&brand=nimbus%2Corbit&minPrice=25000&maxPrice=50000`]: [
        catList([card(4)], { facets, total: 25 }),
      ],
    });
    const user = await open('#products?category=IT&group=laptops');
    const p = await panel();
    for (const t of ['Category', 'Item group', 'Brand', 'Price (incl. GST)', 'Show only'])
      expect(p.getByText(t)).toBeInTheDocument();
    expect(p.getByRole('checkbox', { name: /Laptops/ })).toBeChecked();
    expect(p.getByRole('checkbox', { name: /Consumer electronics/ })).not.toBeChecked();

    await user.click(p.getByRole('checkbox', { name: /Orbit/ }));
    await hashAfter('#products?category=IT&group=laptops&brand=orbit');
    await user.click((await panel()).getByRole('checkbox', { name: /Nimbus/ }));
    await hashAfter('#products?category=IT&group=laptops&brand=nimbus%2Corbit');
    await user.click((await panel()).getByRole('button', { name: '₹25,000 to ₹50,000' }));
    await hashAfter(
      '#products?category=IT&group=laptops&brand=nimbus%2Corbit&minPrice=25000&maxPrice=50000',
    );
    expect(await screen.findByRole('link', { name: /Nimbus Book 4 / })).toBeInTheDocument();
    // the filters on, as chips
    const on = within(screen.getByRole('list', { name: 'Filters on' }));
    for (const t of ['IT', 'Laptops', 'Nimbus', 'Orbit', '₹25,000 to ₹50,000'])
      expect(on.getByRole('button', { name: `Remove ${t}` })).toBeInTheDocument();
    await user.click(on.getByRole('button', { name: 'Remove Orbit' }));
    await hashAfter(
      '#products?category=IT&group=laptops&brand=nimbus&minPrice=25000&maxPrice=50000',
    );
  });

  it('IT > Aio (owner 23-11): every category is a normal row, IT included; more rails under it', async () => {
    const AIO = '/catalogue/products?category=IT&group=aio';
    const five = [1, 2, 3, 4, 5].map((n) => card(n));
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${AIO}`]: [catList(five, { facets })],
      'GET /catalogue/products?category=IT': [
        catList([card(1), card(6), card(7, { offerCount: 1 })], { facets, total: 56 }),
      ],
      'GET /catalogue/products?category=IT&has=offer': [
        catList(
          [card(2, { offerCount: 1 }), card(7, { offerCount: 1 }), card(8, { offerCount: 1 })],
          { facets },
        ),
      ],
    });
    await open('#products?category=IT&group=aio', as('owner'));
    const p = await panel();
    const cats = within(p.getByRole('group', { name: 'Category' }));
    const it = cats.getByRole('checkbox', { name: /^IT/ });
    expect(it).toBeChecked();
    expect(it.closest('label')).toHaveTextContent('IT25');
    expect(cats.getByRole('checkbox', { name: /Consumer electronics/ })).not.toBeChecked();
    // the legends sit above their rows, never floated beside them (the squeezed rows of 23-11)
    for (const legend of document.querySelectorAll('.fp-sec legend'))
      expect(getComputedStyle(legend).float).not.toBe('left');
    expect(
      within(p.getByRole('group', { name: 'Item group' })).getByRole('checkbox', { name: /Aio/ }),
    ).toBeChecked();
    // Ruling 373: under the five, more of IT and its customer offers, without the five again
    const more = within(await screen.findByRole('list', { name: 'More in IT' }));
    expect(more.getAllByRole('link', { name: /Nimbus Book/ }).map((a) => a.textContent)).toEqual([
      expect.stringContaining('Nimbus Book 6'),
      expect.stringContaining('Nimbus Book 7'),
    ]);
    // a rail opens on products not shown above it; the listed five never repeat
    const offers = within(await screen.findByRole('list', { name: 'Customer offers in IT' }));
    expect(offers.getAllByRole('link', { name: /Nimbus Book/ }).map((a) => a.textContent)).toEqual([
      expect.stringContaining('Nimbus Book 8'),
      expect.stringContaining('Nimbus Book 7'),
    ]);
    expect(document.body.textContent).not.toMatch(BANNED_CATALOGUE_WORDS);
  });

  it('a typed price range and the quick toggles', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&minPrice=5000&maxPrice=30000`]: [catList([card(2)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&has=offer&minPrice=5000&maxPrice=30000`]: [
        catList([card(3)], { facets, total: 25 }),
      ],
    });
    const user = await open('#products?category=IT&group=laptops');
    const p = await panel();
    // typed backwards: turned round
    await user.type(p.getByRole('textbox', { name: 'Lowest price in rupees' }), '30000');
    await user.type(p.getByRole('textbox', { name: 'Highest price in rupees' }), '5,000');
    await user.click(p.getByRole('button', { name: 'Go' }));
    await hashAfter('#products?category=IT&group=laptops&minPrice=5000&maxPrice=30000');
    await user.click(await screen.findByRole('button', { name: 'Customer offers' }));
    await hashAfter('#products?category=IT&group=laptops&has=offer&minPrice=5000&maxPrice=30000');
    expect(await screen.findByRole('link', { name: /Nimbus Book 3 / })).toBeInTheDocument();
  });

  it('roles without prices: no price section, and a price range in a link is never sent', async () => {
    for (const [i, role] of (['viewer', 'accounts'] as Role[]).entries()) {
      f.api({ [`GET ${LAPTOPS}`]: [catList([plainCard(1)], { facets, total: 25 })] });
      await open('#products?category=IT&group=laptops&minPrice=1000&maxPrice=9000', as(role));
      const p = await panel();
      expect(p.getByText('Brand')).toBeInTheDocument();
      expect(p.queryByText(/Price/)).toBeNull();
      expect(p.queryByText(/₹/)).toBeNull();
      // the plain list was asked for (the API's own fake answers only exact paths)
      expect(f.sent('GET', LAPTOPS)).toHaveLength(i + 1);
      expect(screen.queryByRole('button', { name: /Remove ₹/ })).toBeNull();
      cleanup();
      window.history.replaceState(null, '', '/');
    }
  });

  it('the narrow sheet keeps a draft until Show results', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets, total: 25 })],
      [`GET ${LAPTOPS}&brand=orbit&new=1`]: [catList([card(2)], { facets, total: 25 })],
    });
    const user = await open('#products?category=IT&group=laptops');
    // review P1 point 20: the category and group opened are the page, not filters
    await user.click(await screen.findByRole('button', { name: 'Filters' }));
    const sheet = within(screen.getByRole('dialog', { name: /Filters/ }));
    await user.click(sheet.getByRole('checkbox', { name: /Orbit/ }));
    await user.click(sheet.getByRole('checkbox', { name: 'New launches' }));
    // nothing sent yet
    expect(window.location.hash).toBe('#products?category=IT&group=laptops');
    expect(sheet.getByRole('heading', { name: 'Filters (2)' })).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Show results' }));
    await hashAfter('#products?category=IT&group=laptops&brand=orbit&new=1');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('link', { name: /Nimbus Book 2 / })).toBeInTheDocument();
  });

  it('a refused price range reloads without it and says so', async () => {
    f.api({
      [`GET ${LAPTOPS}&minPrice=1000`]: [apiError(400, 'price_filter_unavailable')],
      [`GET ${LAPTOPS}`]: [
        catList([plainCard(1, { priceWithheld: 'stale' })], { facets, total: 25 }),
      ],
    });
    await open('#products?category=IT&group=laptops&minPrice=1000');
    expect(await screen.findByText('Price order cannot be shown right now')).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?category=IT&group=laptops');
    expect((await panel()).queryByText('Price (incl. GST)')).toBeNull();
  });

  it('a filter that finds nothing says how to get products back; no stock words anywhere', async () => {
    f.api({
      [`GET ${LAPTOPS}&brand=orbit&new=1`]: [catList([], { facets, total: 0 })],
    });
    await open('#products?category=IT&group=laptops&brand=orbit&new=1');
    expect(await screen.findByText(/No products match these filters/)).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(text).not.toMatch(/stock|warehouse/i);
  });
});

describe('product page offers (Ruling 344)', () => {
  const PID = 'a0000000-0000-4000-8000-000000000001';
  const line = (x: Record<string, unknown>) => ({
    appliesTo: { kind: 'brand' },
    upiCashback: null,
    upiNote: null,
    cardCashback: null,
    cardCashbackPct: null,
    cardLabel: null,
    emiType: null,
    emiTenures: null,
    banks: null,
    minBill: null,
    slabCashback: null,
    maxAmount: null,
    benefitText: null,
    validTo: null,
    ...x,
  });
  const offers = [
    offerCard(1, {
      lines: [
        line({ cardCashbackPct: 5, maxAmount: '5000.00', banks: 'ICICI Bank Credit Card' }),
        line({
          cardCashback: '700.00',
          cardLabel: 'Credit card / No-cost EMI',
          emiType: 'no_cost',
          emiTenures: '3 Mo',
          banks: 'Axis Bank Credit Card',
        }),
      ],
    }),
  ];
  const product = (priced: boolean) => {
    const body = catProduct({
      id: PID,
      price: { amountInclGst: '98000.00', from: '2026-11-01' },
      offerCount: 1,
      offers,
    });
    if (!priced) delete (body.body as { data: Record<string, unknown> }).data['price'];
    return body;
  };

  it('every role: the cashback details as the brand stated them, never a computed price (Ruling 347)', async () => {
    for (const [role, priced] of [
      ['owner', true],
      ['viewer', false],
      ['accounts', false],
    ] as const) {
      f.api({ [`GET /catalogue/products/${PID}`]: [product(priced)] });
      await open(`#product/${PID}`, role === 'owner' ? as('owner') : as(role));
      const region = within(await screen.findByRole('region', { name: 'Customer offers' }));
      const text = region.getByRole('list').textContent ?? '';
      expect(text).toContain('5% cashback');
      expect(text).toContain('ICICI Bank Credit Card');
      expect(text).toContain('No-cost EMI');
      expect(text).toContain('up to 3 months');
      expect(text).toContain('₹700 cashback');
      expect(text).not.toMatch(/Buy for|EMI ₹|× \dm|93,100|4,900/);
      const first = region.getAllByRole('listitem')[0]!;
      expect(within(first).getByRole('link')).toHaveAttribute('href', `#offer/${OID(1)}`);
      expect(document.body.textContent).not.toMatch(BANNED_OFFER_WORDS);
      expect(region.getByRole('link', { name: 'See all offers' })).toHaveAttribute(
        'href',
        `#offer/${OID(1)}`,
      );
      cleanup();
    }
  });

  it('a product card with an offer carries the badge on its photo; Home has no offer rail', async () => {
    const home = catHome({ offers: [offerCard(2)], newLaunches: [card(7, { offerCount: 2 })] });
    f.api({ 'GET /catalogue/home': [home] });
    await open('#');
    const p = await screen.findByRole('link', { name: /Nimbus Book 7 / });
    // Ruling 408, review P0 point 5: the quiet "Customer offer" chip, last in the stack.
    expect(p.querySelector('.pc-art .bdg-card .bdg-k-offer')).toHaveTextContent('Customer offer');
    expect(p.querySelector('.pc-art .bdg-card .bdg:last-child')).toHaveClass('bdg-k-offer');
    expect(screen.queryByRole('region', { name: 'Customer offers' })).toBeNull();
    expect(document.body.textContent).not.toContain('Nimbus festive card cashback 2');
  });
});
