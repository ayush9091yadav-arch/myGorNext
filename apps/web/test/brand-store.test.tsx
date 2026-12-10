// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { usage } from '../src/usage';
import {
  CAT_AS_OF,
  FIRM_A,
  PH,
  card,
  catList,
  catProduct,
  fakeApi,
  me,
  offerCard,
  ok,
  plainCard,
} from './helpers/fake-api';

/* Ruling 418: brand stores on the web. Synthetic brands, products and figures. */

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T06:00:00.000Z'));
  f = fakeApi();
  usage.wipe();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

const store = (over: Record<string, unknown> = {}, priced = true) => {
  const c = priced ? card : plainCard;
  return ok({
    data: {
      brand: { slug: 'nimbus', name: 'Nimbus', code: 'NIM' },
      categories: ['IT', 'CE'],
      total: 12,
      groups: [
        { slug: 'laptops', name: 'Laptops', count: 9, photo: { id: PH(1) } },
        { slug: 'monitors', name: 'Monitors', count: 3, photo: null },
      ],
      banner: { photo: { id: PH(2) } },
      offers: [offerCard(1, { brand: { slug: 'nimbus', name: 'Nimbus' } })],
      bestsellers: [1, 2, 3].map((n) => c(n, { isBestseller: true })),
      // Ruling 421: a product shows in one rail only (card 3 stays a Bestseller)
      newLaunches: [3, 4, 5, 6].map((n) => c(n, { isNew: true })),
      bundles: [7, 8, 9].map((n) => c(n)),
      ...over,
    },
    asOf: CAT_AS_OF,
  });
};
const all = (priced = true) => catList([(priced ? card : plainCard)(4)]);
const LETTERS = ok({
  data: {
    letters: [1, 2, 3, 4].map((n) => ({
      id: `6d000000-0000-4000-8000-00000000000${n}`,
      kind: 'price_change',
      brand: n === 4 ? 'Other' : 'Nimbus',
      brandCode: n === 4 ? 'OTH' : 'NIM',
      title: `Nimbus letter ${n}`,
      letterDate: '2026-11-20',
      validTill: null,
      older: false,
      unread: false,
    })),
    unread: 0,
    kinds: ['price_change'],
    brands: [{ code: 'NIM', name: 'Nimbus' }],
  },
  asOf: CAT_AS_OF,
});

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('the brand store page (Ruling 418)', () => {
  it('#brand/<slug> shows the brand panel, the store tabs and every section in order', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /letters': [LETTERS],
    });
    await open('#brand/nimbus', as('owner'));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Welcome to Nimbus' }),
    ).toBeInTheDocument();
    // Ruling 421: real counts in place of the tagline; no "Brand store" kicker
    // Fable 24-11: one subtitle at every width
    expect(screen.getByText('12 products · 2 categories')).toBeInTheDocument();
    expect(screen.queryByText(/Authorised GroNext partner brand/)).toBeNull();
    expect(screen.queryByText('Brand store')).toBeNull();
    expect(document.title).toBe('Nimbus | myGroNext');
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');
    // the store's tabs (its one category row): All, the groups, Customer offers (live offers
    // only; review P1 point 35: their only place in the store); no counts
    const tabs = within(screen.getByRole('tablist', { name: 'Nimbus store' }));
    expect(tabs.getAllByRole('tab').map((b) => b.textContent)).toEqual([
      'Home',
      'Laptops',
      'Monitors',
      'Customer offers',
    ]);
    expect(tabs.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
    // the brand's search: in the bar on a computer, behind a search button on a phone
    expect(
      screen.getByRole('searchbox', { name: 'Search Nimbus products', hidden: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open search' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: /All products/ });
    // Amazon-v2 (as amazon.in/stores/HP, owner 27-11): Bestsellers under the big picture, then
    // the range banners (none in this small store), Shop by category, New launches, then the
    // grid and the letters; no offers block, no Bundles row, no "About" range
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('heading', { level: 2 })
          .map((h) => h.textContent?.replace(/\s*\d+ products?$/, '')),
      ).toEqual(['Bestsellers', 'Shop by category', 'New launches', 'All products', 'Letters']),
    );
    for (const gone of ['Customer offers', 'Bundles'])
      expect(screen.queryByRole('region', { name: gone })).toBeNull();
    expect(screen.queryByRole('button', { name: /About Nimbus/ })).toBeNull();
    // a tile per group: its real catalogue photo, or the honest grey box with the category's
    // outline icon (never a made-up picture); its name and the real count
    const tiles = within(screen.getByRole('region', { name: 'Shop by category' }));
    const laptops = tiles.getByRole('button', { name: /Laptops/ });
    expect(laptops).toHaveTextContent('9 products');
    expect(laptops.querySelector('img')?.getAttribute('src')).toContain(PH(1));
    const monitors = tiles.getByRole('button', { name: /Monitors/ });
    expect(monitors.querySelector('img')).toBeNull();
    expect(monitors.querySelector('.ph-glyph')).not.toBeNull();
    // the rows: product cards, a product in one row only (card 3 stays a Bestseller)
    const best = within(screen.getByRole('list', { name: 'Bestsellers' }));
    expect(best.getAllByRole('link', { name: /./ }).length).toBeGreaterThanOrEqual(3);
    const fresh = screen.getByRole('list', { name: 'New launches' });
    expect(within(fresh).getAllByRole('listitem')).toHaveLength(3);
    // the grid carries the sort and the filters
    expect(screen.getByText('Sort by')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Filters/ })).toHaveAttribute(
      'href',
      '#products?brand=nimbus&sort=newest',
    );
    // Letters: the brand's latest three, then See all on the brand.
    const letters = within(await screen.findByRole('region', { name: 'Letters' }));
    expect(letters.getAllByRole('listitem')).toHaveLength(3);
    expect(letters.queryByText('Nimbus letter 4')).toBeNull();
    expect(letters.getByRole('link', { name: /See all/ })).toHaveAttribute(
      'href',
      '#letters?brand=NIM',
    );
  });

  it('a brand offer card never shows a price; empty sections and letters for viewers hide', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [
        store({ offers: [], newLaunches: [], bundles: [], groups: [] }, false),
      ],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all(false)],
    });
    await open('#brand/nimbus', as('viewer'));
    await screen.findByRole('heading', { level: 1, name: 'Welcome to Nimbus' });
    await screen.findByRole('heading', { name: /All products/ });
    for (const gone of ['Customer offers', 'New launches', 'Bundles', 'Letters'])
      expect(screen.queryByRole('region', { name: gone })).toBeNull();
    // Fable 24-11: every store keeps the bar; one group: the "Home" tab only (v3: Amazon's word)
    expect(
      within(screen.getByRole('tablist'))
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Home']);
    expect(screen.queryByRole('region', { name: 'Shop by category' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Offers' })).toBeNull();
    // with one group the bar still holds the brand's search
    expect(
      screen.getByRole('searchbox', { name: 'Search Nimbus products', hidden: true }),
    ).toBeInTheDocument();
    expect(f.sent('GET', '/letters')).toHaveLength(0);
    expect(screen.getByRole('main').textContent).not.toMatch(/₹|Buy for|stock/i);
    expect(screen.getByText('Prices are not shown on this login')).toBeInTheDocument();
  });

  it('the offer cards carry no "Buy for" or price, for a price role too', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store({ bestsellers: [], newLaunches: [], bundles: [] })],
      'GET /catalogue/products?brand=nimbus&sort=newest': [catList([])],
      'GET /letters': [
        ok({ data: { letters: [], unread: 0, kinds: [], brands: [] }, asOf: CAT_AS_OF }),
      ],
    });
    const user = await open('#brand/nimbus', as('owner'));
    // review P1 point 35: the offers are only on the store's "Customer offers" tab
    await screen.findByRole('heading', { name: /All products/ });
    expect(screen.queryByRole('region', { name: 'Customer offers' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Customer offers' }));
    expect(screen.getByRole('tab', { name: 'Customer offers' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const offers = await screen.findByRole('region', { name: 'Customer offers' });
    // the tab shows the offers only, not the grid
    expect(screen.queryByRole('heading', { name: /All products/ })).toBeNull();
    expect(offers.textContent).not.toMatch(/Buy for|incl\. GST|₹\d+(?!,?\d* cashback)/);
    // Ruling 421: in its own store an offer has no brand label; a single offer is one card
    expect(within(offers).getAllByRole('listitem')).toHaveLength(1);
    expect(within(offers).queryByText('Nimbus')).toBeNull();
    expect(within(offers).getByText('See offer')).toBeInTheDocument();
    expect(within(offers).queryByRole('link', { name: /See all/ })).toBeNull();
  });

  it('a tab narrows the store and the product grid to that type', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/brands/nimbus?group=monitors': [
        store({ total: 3, bestsellers: [], newLaunches: [], bundles: [] }),
      ],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /catalogue/products?group=monitors&brand=nimbus&sort=newest': [catList([card(7)])],
      'GET /letters': [LETTERS],
    });
    const user = await open('#brand/nimbus', as('purchaser'));
    await screen.findByRole('heading', { name: /All products/ });
    await user.click(screen.getByRole('tab', { name: 'Monitors' }));
    expect(screen.getByRole('tab', { name: 'Monitors' })).toHaveAttribute('aria-selected', 'true');
    // the grid takes the group's name
    expect(await screen.findByRole('heading', { level: 2, name: /^Monitors/ })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Nimbus Book 7/ })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Home' }));
    expect(screen.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
    expect(f.sent('GET', '/catalogue/brands/nimbus?group=monitors')).toHaveLength(1);
  });

  it('Ruling 440: a "Shop by category" tile opens its group, as its tab does', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/brands/nimbus?group=laptops': [
        store({ total: 9, bestsellers: [], newLaunches: [], bundles: [] }),
      ],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /catalogue/products?group=laptops&brand=nimbus&sort=newest': [catList([card(7)])],
      'GET /letters': [LETTERS],
    });
    const user = await open('#brand/nimbus', as('purchaser'));
    const tiles = within(await screen.findByRole('region', { name: 'Shop by category' }));
    await user.click(tiles.getByRole('button', { name: /Laptops/ }));
    expect(screen.getByRole('tab', { name: 'Laptops' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { level: 2, name: /^Laptops/ })).toBeInTheDocument();
    // a picked group has no tiles
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Shop by category' })).toBeNull(),
    );
    expect(usage.pending().some((e) => e.section === 'groups')).toBe(true);
  });

  it('records brand_view once, and the section followed on brand_view', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /letters': [LETTERS],
    });
    const user = await open('#brand/nimbus', as('owner'));
    await screen.findByRole('heading', { name: /All products/ });
    await user.click(screen.getByRole('tab', { name: 'Laptops' }));
    await user.click(screen.getByRole('tab', { name: 'Home' }));
    const views = usage.pending().filter((e) => e.kind === 'brand_view');
    expect(views.map((e) => [e.subjectId, e.section ?? null])).toEqual([
      ['nimbus', null],
      ['nimbus', 'groups'],
    ]);
  });

  it("Fable 24-11: a small store has the big store's bar (All, the search) and the same sort and filters", async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [
        store({
          total: 3,
          groups: [{ slug: 'laptops', name: 'Laptops', count: 3, photo: { id: PH(1) } }],
          offers: [],
        }),
      ],
      'GET /catalogue/products?brand=nimbus&sort=newest': [catList([card(1), card(2), card(3)])],
      'GET /letters': [LETTERS],
    });
    await open('#brand/nimbus', as('owner'));
    await screen.findByRole('heading', { name: /All products/ });
    const bar = screen.getByRole('navigation', { name: 'Nimbus store menu' });
    expect(
      within(bar)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Home']);
    const panel = document.querySelector<HTMLElement>('.sf-welcome')!;
    expect(within(panel).queryByRole('searchbox', { hidden: true })).toBeNull();
    expect(
      within(bar).getByRole('searchbox', { name: 'Search Nimbus products', hidden: true }),
    ).toHaveAttribute('placeholder', 'Search Nimbus');
    expect(screen.getAllByText('3 products · Laptops')[0]).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Laptops, 3 products/ })).toBeNull();
    expect(screen.getByText('Sort by')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Filters/ })).toBeInTheDocument();
  });

  it('the store search opens the brand list with the words (Ruling 421)', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /letters': [LETTERS],
    });
    const user = await open('#brand/nimbus', as('owner'));
    await user.click(await screen.findByRole('button', { name: 'Open search' }));
    await user.type(
      await screen.findByRole('searchbox', { name: 'Search Nimbus products', hidden: true }),
      'i5 16gb',
    );
    const bar = screen.getByRole('navigation', { name: 'Nimbus store menu' });
    await user.click(within(bar).getByRole('button', { name: 'Search', hidden: true }));
    expect(window.location.hash).toBe('#products?q=i5%2016gb&brand=nimbus');
  });

  it('an unknown or malformed brand: a 404 notice, or Shop', async () => {
    f.api({ 'GET /catalogue/brands/nobody': [ok({ code: 'not_found' }, 404)] });
    await open('#brand/nobody');
    await waitFor(() => expect(f.sent('GET', '/catalogue/brands/nobody')).toHaveLength(1));
    expect(screen.queryByRole('heading', { level: 1, name: 'Welcome to Nimbus' })).toBeNull();
    cleanup();
    await open('#brand/Not_A_Slug');
    expect(f.sent('GET', '/catalogue/brands/Not_A_Slug')).toHaveLength(0);
  });
});

describe('entry points (Ruling 418)', () => {
  it('the product page links "Visit the GroNext Nimbus store"', async () => {
    f.api({
      [`GET /catalogue/products/${card(1).id}`]: [catProduct({ brandSlug: 'nimbus' })],
    });
    await open(`#product/${card(1).id}`);
    expect(
      await screen.findByRole('link', { name: 'Visit the GroNext Nimbus store' }),
    ).toHaveAttribute('href', '#brand/nimbus');
  });

  it('an older API without brandSlug keeps the plain brand name', async () => {
    f.api({ [`GET /catalogue/products/${card(1).id}`]: [catProduct()] });
    await open(`#product/${card(1).id}`);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: /Visit the .* store/ })).toBeNull();
  });

  it('a list of one brand (a brand chip in search results) links to its store', async () => {
    f.api({
      'GET /catalogue/products?q=book&brand=nimbus': [
        catList([card(1)], { facets: { brands: [{ slug: 'nimbus', name: 'Nimbus', count: 1 }] } }),
      ],
    });
    await open('#products?q=book&brand=nimbus');
    expect(await screen.findByRole('link', { name: /Visit the Nimbus store/ })).toHaveAttribute(
      'href',
      '#brand/nimbus',
    );
  });
});
