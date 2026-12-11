// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { BANNED_CATALOGUE_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  PID,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  offerCard,
  plainCard,
} from './helpers/fake-api';

// Ruling 386: a few search results as wide rows, rails under them, and a helpful empty search.
const NOW = new Date('2026-11-20T06:00:00.000Z');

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
  f.api({ 'GET /me': [{ status: 200, body: m }] });
  render(<App />);
  await screen.findByRole('banner');
}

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

const SEARCH = '/catalogue/products?q=883tu';
const facets = {
  brands: [{ slug: 'nimbus', name: 'Nimbus', count: 1 }],
  groups: [{ slug: 'laptops', name: 'Laptops', count: 1 }],
  categories: [{ code: 'IT', count: 1 }],
};
const longName =
  'Nimbus Book 1 i5 16GB 512GB 15.6 inch FHD Windows 11 Office Home 2024 Natural Silver';

function searchApi(priced: boolean) {
  const one = priced
    ? card(1, { name: longName, offerCount: 1 })
    : plainCard(1, { name: longName, offerCount: 1 });
  const product = catProduct({
    ...one,
    partNo: 'PN-883TU',
    warranty: '1 year onsite',
    offers: [
      offerCard(1, {
        lines: [
          line({ cardCashback: '4000.00', banks: 'Axis Bank' }),
          line({ cardCashback: '2500.00', banks: 'HDFC Bank' }),
          line({ emiType: 'no_cost', emiTenures: '3 & 6 Mo' }),
        ],
      }),
    ],
  });
  if (!priced) delete (product.body as { data: Record<string, unknown> }).data['price'];
  const near = (n: number, amount: string, brand = 'Nimbus') =>
    priced
      ? card(n, { brand, price: { amountInclGst: amount, from: '2026-11-01' } })
      : plainCard(n, { brand });
  f.api({
    [`GET ${SEARCH}`]: [catList([one], { facets })],
    [`GET /catalogue/products/${PID(1)}`]: [product],
    'GET /catalogue/products?group=laptops': [
      catList([
        one,
        near(2, '99000.00', 'Orbit'),
        near(3, '58000.00', 'Orbit'),
        near(4, '120000.00'),
      ]),
    ],
    'GET /catalogue/products?brand=nimbus': [
      catList([one, near(4, '120000.00'), near(5, '30000.00')]),
    ],
    // only the listed product has an offer: the rail would repeat it, so it is left out
    'GET /catalogue/products?group=laptops&has=offer': [catList([one, near(6, '50000.00')])],
  });
}

describe('few search results (Ruling 386)', () => {
  it('a wide row: full name, brand, group, model, part no., warranty, offers line, price, no side panel', async () => {
    searchApi(true);
    await open('#products?q=883tu', as('owner'));
    const rows = await screen.findByRole('list', { name: 'Products' });
    const row = within(rows).getAllByRole('listitem')[0]!;
    expect(within(row).getByRole('heading', { level: 2, name: longName })).toBeInTheDocument();
    await waitFor(() => expect(row).toHaveTextContent('Part no.PN-883TU'));
    expect(row).toHaveTextContent('ModelNB-1');
    expect(row).toHaveTextContent('Warranty1 year onsite');
    expect(within(row).getByRole('link', { name: 'Laptops' })).toHaveAttribute(
      'href',
      '#products?group=laptops',
    );
    expect(row).toHaveTextContent('Customer offers₹4,000 card cashback · No-cost EMI');
    expect(row).toHaveTextContent('₹54,990.00 incl. GST');
    // no "Buy for" figure from the dealer price (Ruling 347), no MRP or discount, no stock
    expect(row.textContent).not.toMatch(/Buy for|MRP|% off|stock|warehouse/i);
    expect(screen.queryByRole('region', { name: 'Filters' })).toBeNull();
    expect(screen.queryByText(/Showing 1 of 1/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/partner portal/i);
  });

  it('rails: similar (brand first, then nearest price), more from the brand; a rail of under 2 is dropped', async () => {
    searchApi(true);
    await open('#products?q=883tu', as('owner'));
    const similar = await screen.findByRole('region', { name: 'Similar products' });
    // card(4) is Nimbus (the same brand) though far in price; then the nearest Orbit prices.
    // It is shown in Similar first, so More from Nimbus opens on card(5).
    const names = within(similar)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h?.startsWith('#product/'));
    expect(names).toEqual([`#product/${PID(4)}`, `#product/${PID(3)}`, `#product/${PID(2)}`]);
    const brand = await screen.findByRole('region', { name: 'More from Nimbus' });
    expect(within(brand).getAllByRole('listitem')[0]).toHaveTextContent('Nimbus Book 5');
    // the listed product is never repeated in a rail
    expect(within(similar).queryByText(longName)).toBeNull();
    // Customer offers in Laptops has one product of its own: dropped
    expect(screen.queryByRole('region', { name: 'Customer offers in Laptops' })).toBeNull();
  });

  it('roles without prices: no figure in the row, the offers line still shows', async () => {
    searchApi(false);
    await open('#products?q=883tu', as('viewer'));
    const row = within(await screen.findByRole('list', { name: 'Products' })).getAllByRole(
      'listitem',
    )[0]!;
    await waitFor(() => expect(row).toHaveTextContent('₹4,000 card cashback'));
    expect(row.textContent).not.toMatch(/₹54,990|incl\. GST|Price on request/);
  });
});

describe('a search with no results (Ruling 386)', () => {
  it('tips, the biggest item groups and brands, and new arrivals, all from real reads', async () => {
    f.api({
      'GET /catalogue/products?q=zzqx': [catList([], { facets: { brands: [] } })],
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products': [
        catList([card(9)], {
          facets: {
            brands: [
              { slug: 'orbit', name: 'Orbit', count: 5 },
              { slug: 'nimbus', name: 'Nimbus', count: 20 },
            ],
          },
        }),
      ],
    });
    await open('#products?q=zzqx');
    expect(
      await screen.findByRole('heading', { name: 'No results for “zzqx”' }),
    ).toBeInTheDocument();
    // search redesign (owner 11-12-2026): plain chips, as the app
    const types = within(await screen.findByRole('list', { name: 'Popular categories' }));
    expect(types.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '#products?group=laptops',
      '#products?group=monitors',
      '#products?group=refrigerators',
    ]);
    const brands = within(await screen.findByRole('list', { name: 'Brands' }));
    expect(brands.getAllByRole('link')[0]).toHaveTextContent('Nimbus');
    expect(brands.getAllByRole('link')[0]).toHaveAttribute('href', '#brand/nimbus');
    expect(await screen.findByRole('region', { name: 'New arrivals' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(BANNED_CATALOGUE_WORDS);
  });
});
