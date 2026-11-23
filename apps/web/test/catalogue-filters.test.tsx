// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_CATALOGUE_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  apiError,
  card,
  catHome,
  catList,
  fakeApi,
  me,
  ok,
  plainCard,
} from './helpers/fake-api';

// Ruling 342: the product list's filters; Ruling 343: Home's brand offer cards and the badge.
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
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets })],
      [`GET ${LAPTOPS}&brand=orbit`]: [catList([card(2)], { facets })],
      [`GET ${LAPTOPS}&brand=nimbus%2Corbit`]: [catList([card(3)], { facets })],
      [`GET ${LAPTOPS}&brand=nimbus%2Corbit&minPrice=25000&maxPrice=50000`]: [
        catList([card(4)], { facets }),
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

  it('a typed price range and the quick toggles', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets })],
      [`GET ${LAPTOPS}&minPrice=5000&maxPrice=30000`]: [catList([card(2)], { facets })],
      [`GET ${LAPTOPS}&has=offer&minPrice=5000&maxPrice=30000`]: [catList([card(3)], { facets })],
    });
    const user = await open('#products?category=IT&group=laptops');
    const p = await panel();
    // typed backwards: turned round
    await user.type(p.getByRole('textbox', { name: 'Lowest price in rupees' }), '30000');
    await user.type(p.getByRole('textbox', { name: 'Highest price in rupees' }), '5,000');
    await user.click(p.getByRole('button', { name: 'Go' }));
    await hashAfter('#products?category=IT&group=laptops&minPrice=5000&maxPrice=30000');
    await user.click(await screen.findByRole('button', { name: 'With brand offer' }));
    await hashAfter('#products?category=IT&group=laptops&has=offer&minPrice=5000&maxPrice=30000');
    expect(await screen.findByRole('link', { name: /Nimbus Book 3 / })).toBeInTheDocument();
  });

  it('roles without prices: no price section, and a price range in a link is never sent', async () => {
    for (const [i, role] of (['viewer', 'accounts'] as Role[]).entries()) {
      f.api({ [`GET ${LAPTOPS}`]: [catList([plainCard(1)], { facets })] });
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
      [`GET ${LAPTOPS}`]: [catList([card(1)], { facets })],
      [`GET ${LAPTOPS}&brand=orbit&new=1`]: [catList([card(2)], { facets })],
    });
    const user = await open('#products?category=IT&group=laptops');
    await user.click(await screen.findByRole('button', { name: 'Filters (2)' }));
    const sheet = within(screen.getByRole('dialog', { name: /Filters/ }));
    await user.click(sheet.getByRole('checkbox', { name: /Orbit/ }));
    await user.click(sheet.getByRole('checkbox', { name: 'New launches' }));
    // nothing sent yet
    expect(window.location.hash).toBe('#products?category=IT&group=laptops');
    expect(sheet.getByRole('heading', { name: 'Filters (4)' })).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Show results' }));
    await hashAfter('#products?category=IT&group=laptops&brand=orbit&new=1');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('link', { name: /Nimbus Book 2 / })).toBeInTheDocument();
  });

  it('a refused price range reloads without it and says so', async () => {
    f.api({
      [`GET ${LAPTOPS}&minPrice=1000`]: [apiError(400, 'price_filter_unavailable')],
      [`GET ${LAPTOPS}`]: [catList([plainCard(1, { priceWithheld: 'stale' })], { facets })],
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

describe('home brand offers (Ruling 343)', () => {
  it('the lead rail: dark offer cards with the end day; offer badge on product photos', async () => {
    const home = catHome({
      offers: [
        {
          id: '0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
          brand: { slug: 'nimbus', name: 'Nimbus' },
          category: 'IT',
          title: 'Winter card offer',
          type: 'card_cashback',
          audience: 'customers',
          headline: 'Up to ₹5,000 cashback',
          validFrom: '2026-11-01',
          validTo: '2026-11-20',
        },
      ],
      newLaunches: [card(7, { offerCount: 2 })],
    });
    f.api({ 'GET /catalogue/home': [home] });
    await open('#');
    const rail = within(await screen.findByRole('list', { name: 'Brand offers' }));
    const o = rail.getByRole('link', { name: /Up to ₹5,000 cashback/ });
    expect(o).toHaveTextContent('Ends today');
    expect(o).toHaveAttribute('href', '#offer/0f5a6b7c-8d9e-4f01-a234-56789abcdef0');
    expect(o.closest('li')).toHaveClass('oc-hero');
    const p = await screen.findByRole('link', { name: /Nimbus Book 7 / });
    expect(p.querySelector('.pc-art .pc-offer')).toHaveTextContent('2 brand offers');
  });
});
