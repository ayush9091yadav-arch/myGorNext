// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_CATALOGUE_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  BUNDLE,
  FIRM_A,
  FIRM_B,
  PH,
  PID,
  apiError,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  held,
  me,
  notSynced,
  ok,
  plainCard,
} from './helpers/fake-api';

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
const main = () => within(screen.getByRole('main'));
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));
const visible = () => document.body.textContent ?? '';

describe('catalogue: shop', () => {
  it('shop shows categories and groups with counts', async () => {
    f.api({ 'GET /catalogue/home': [catHome()] });
    const user = await open('#shop');
    expect(await screen.findByRole('heading', { level: 1, name: 'Shop' })).toBeInTheDocument();
    const rail = within(await screen.findByRole('navigation', { name: 'Categories' }));
    expect(rail.getAllByRole('link').map((a) => a.textContent)).toEqual([
      'IT',
      'Small domestic appliances',
    ]);
    expect(rail.getByRole('link', { name: 'IT' })).toHaveAttribute('aria-current', 'true');
    const laptops = main().getByRole('link', { name: /Laptops/ });
    expect(laptops).toHaveAttribute('href', '#products?category=IT&group=laptops');
    expect(laptops).toHaveTextContent('42');
    expect(main().getByRole('link', { name: /Monitors/ })).toHaveTextContent('17');
    expect(main().queryByRole('link', { name: /Refrigerators/ })).toBeNull();
    // the shop tab is the open one
    expect(nav().getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');

    await user.click(rail.getByRole('link', { name: 'Small domestic appliances' }));
    await waitFor(() =>
      expect(main().getByRole('link', { name: /Refrigerators/ })).toHaveTextContent('9'),
    );
    expect(rail.getByRole('link', { name: 'Small domestic appliances' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(main().queryByRole('link', { name: /Laptops/ })).toBeNull();
  });

  it('the open category is a landing page from real reads (Ruling 373)', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?category=IT': [
        catList(
          [card(1, { isNew: true }), card(2, { isNew: true }), card(3, { offerCount: 1 }), card(4)],
          {
            total: 59,
            facets: {
              brands: [
                { slug: 'nimbus', name: 'Nimbus', count: 40 },
                { slug: 'zephyr', name: 'Zephyr', count: 19 },
              ],
            },
          },
        ),
      ],
      'GET /catalogue/products?category=IT&group=laptops': [
        catList(
          Array.from({ length: 6 }, (_, i) => card(i + 10)),
          { total: 42 },
        ),
      ],
      'GET /catalogue/products?category=IT&has=offer': [
        catList([card(3, { offerCount: 1 }), card(30, { offerCount: 2 })], { total: 12 }),
      ],
      'GET /catalogue/products?category=IT&group=monitors': [
        catList([card(40, { price: { amountInclGst: '8999.00', from: '2026-11-01' } })], {
          total: 17,
        }),
      ],
    });
    await open('#shop', as('owner'));
    // the band: name, counts (review P0 point 26: no customer-offer count), See all
    expect(await screen.findByRole('heading', { name: 'IT', level: 2 })).toBeInTheDocument();
    await waitFor(() => expect(visible()).toContain('59 products · 2 brands'));
    expect(visible()).not.toContain('with customer offers ·');
    expect(visible()).not.toMatch(/\d+ with customer offers/);
    expect(main().getByRole('link', { name: /See all 59 products/ })).toHaveAttribute(
      'href',
      '#products?category=IT',
    );
    // Shop by type: real photo tiles with counts
    const types = within(screen.getByRole('list', { name: 'Types in IT' }));
    expect(types.getByRole('link', { name: /Laptops/ })).toHaveAttribute(
      'href',
      '#products?category=IT&group=laptops',
    );
    // Top brands (owner 27-11): a logo, else a clean wordmark; each a filtered list
    const brands = within(screen.getByRole('list', { name: 'Top brands' }));
    expect(brands.getByRole('link', { name: /Nimbus 40 products/ })).toHaveAttribute(
      'href',
      '#products?category=IT&brand=nimbus',
    );
    // rails in page order: the groups (review P1 point 29: no offers rail); two new arrivals
    // are too few for a rail (owner 27-11: they go in a 2 x 2 card when they have photos)
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'IT',
        'Shop by type',
        'Top brands',
        'Shop by price',
        'Laptops',
        'Monitors',
      ]),
    );
    expect(
      within(screen.getByRole('list', { name: 'Laptops' })).getAllByRole('link', {
        name: /Nimbus Book/,
      }),
    ).toHaveLength(6);
    expect(screen.queryByRole('list', { name: 'New arrivals' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'With customer offers' })).toBeNull();
    // Shop by price: only ranges that hold a product seen (54,990 and 8,999), GST-inclusive
    const price = within(screen.getByRole('list', { name: 'Shop by price' }));
    expect(price.getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Under ₹10,000',
      '₹50,000 to ₹1,00,000',
    ]);
    expect(price.getByRole('link', { name: 'Under ₹10,000' })).toHaveAttribute(
      'href',
      '#products?category=IT&maxPrice=10000',
    );
    expect(visible()).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(visible()).not.toMatch(/mrp|% off|stock|warehouse|coming soon|placeholder/i);
  });

  it('names the category bundles near the top: "Laptops bundles" (Ruling 403)', async () => {
    const bundled = (n: number) => card(n, { bundle: BUNDLE });
    f.api({
      'GET /catalogue/home': [catHome({ bundles: [bundled(50)] })],
      'GET /catalogue/products?category=IT': [catList([card(1), card(2)], { total: 59 })],
      'GET /catalogue/products?category=IT&has=bundle': [
        catList([bundled(50), bundled(51), bundled(52)], {
          total: 3,
          facets: {
            brands: [{ slug: 'nimbus', name: 'Nimbus', count: 3 }],
            groups: [{ slug: 'laptops', name: 'Laptops', count: 3 }],
          },
        }),
      ],
    });
    await open('#shop', as('owner'));
    const link = await screen.findByRole('link', { name: /Laptops bundles/ });
    expect(link).toHaveAttribute('href', '#products?category=IT&group=laptops&has=bundle');
    expect(link).toHaveTextContent('3 products');
    // in the band, with the category's own "See all"
    const band = screen.getByRole('heading', { name: 'IT', level: 2 }).closest('header')!;
    expect(within(band as HTMLElement).getByRole('link', { name: /Laptops bundles/ })).toBe(link);
    // never an add-on price or a saving (Ruling 122)
    expect(link.textContent).not.toMatch(/₹|save|saving|free/i);
  });

  it('no bundle entry when the category has none (Ruling 403)', async () => {
    f.api({
      'GET /catalogue/home': [catHome({ bundles: [card(50, { bundle: BUNDLE })] })],
      'GET /catalogue/products?category=IT': [catList([card(1)], { total: 59 })],
      'GET /catalogue/products?category=IT&has=bundle': [catList([], { total: 0 })],
    });
    await open('#shop', as('owner'));
    await screen.findByRole('heading', { name: 'IT', level: 2 });
    await waitFor(() => expect(visible()).toContain('59 products'));
    expect(screen.queryByRole('link', { name: /\w bundles/ })).toBeNull();
  });

  it('a role without prices gets no price ranges and the quiet line, no role words', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?category=IT': [catList([plainCard(1), plainCard(2)])],
    });
    await open('#shop', as('viewer'));
    await screen.findByRole('list', { name: 'Top brands' });
    expect(screen.queryByRole('heading', { name: 'Shop by price' })).toBeNull();
    expect(visible()).toContain('Prices are not shown on this login');
    expect(visible()).not.toMatch(/₹|viewer|dealer/i);
    expect(f.sent('GET', '/catalogue/products?category=IT&minPrice=1')).toHaveLength(0);
  });

  it('a group photo loads lazily in a fixed box; the label names the tile', async () => {
    f.api({ 'GET /catalogue/home': [catHome()] });
    await open('#shop');
    const tile = await screen.findByRole('link', { name: 'Laptops 42 items' });
    const img = tile.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('src', `/v1/catalogue/photos/${PH(90)}?size=thumb&fit=trim`);
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('width');
    expect(img).toHaveAttribute('height');
  });

  it('before the first sync the shop says the catalogue is being set up', async () => {
    f.api({ 'GET /catalogue/home': [notSynced] });
    await open('#shop');
    expect(await screen.findByText('The catalogue is being set up.')).toBeInTheDocument();
    expect(visible()).not.toMatch(BANNED_CATALOGUE_WORDS);
  });
});

describe('catalogue: product list', () => {
  it('product cards show the price only when the API sends one', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      [`GET ${LAPTOPS}`]: [catList([card(1, { isNew: true }), card(2), card(3), card(4), card(5)])],
    });
    await open('#products?category=IT&group=laptops');
    const first = await screen.findByRole('link', { name: /Nimbus Book 1 i5/ });
    expect(first).toHaveAttribute('href', `#product/${PID(1)}`);
    expect(first).toHaveTextContent('₹54,990');
    expect(first).toHaveTextContent('incl. GST');
    expect(first).toHaveTextContent('New');
    expect(first).toHaveTextContent('NB-1');
    // the first row loads at once; the rest only as they scroll in
    const img = within(first).getByRole('img', { name: 'Nimbus Book 1 i5 16GB 512GB' });
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('src', `/v1/catalogue/photos/${PH(1)}?size=thumb&fit=trim`);
    const later = screen.getByRole('img', { name: 'Nimbus Book 5 i5 16GB 512GB' });
    expect(later).toHaveAttribute('loading', 'lazy');
    expect(later).toHaveAttribute('width', '400');
    expect(later).toHaveAttribute('height', '400');
    expect(screen.getByRole('heading', { level: 1, name: 'Laptops' })).toBeInTheDocument();
    expect(screen.queryByText('Prices are not shown on this login')).toBeNull();
    cleanup();

    f.api({ [`GET ${LAPTOPS}`]: [catList([plainCard(1), plainCard(2)])] });
    await open('#products?category=IT&group=laptops', as('viewer'));
    const v = await screen.findByRole('link', { name: /Nimbus Book 1 i5/ });
    expect(v).not.toHaveTextContent('₹');
    expect(v).not.toHaveTextContent('incl. GST');
    expect(screen.getByText('Prices are not shown on this login')).toBeInTheDocument();
    expect(visible()).not.toMatch(/₹|Price on request|price limit/);
  });

  it('price on request and withheld messages', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([
          card(1, { price: { amountInclGst: null, from: null } }),
          plainCard(3, { priceWithheld: 'stale' }),
        ]),
      ],
    });
    await open('#products?category=IT&group=laptops');
    // Ruling 386: a few results are wide rows; the price sits in the row's buy box.
    expect(
      (await screen.findByRole('link', { name: /^Nimbus Book 1 / })).closest('li'),
    ).toHaveTextContent('Price on request');
    expect(screen.getByRole('link', { name: /Nimbus Book 3 / }).closest('li')).toHaveTextContent(
      'Prices are being updated',
    );
    expect(visible()).not.toMatch(/₹/);
    // no price-view limit (owner 21-11-2026, Ruling 114): never a limit message
    expect(visible()).not.toMatch(/limit/i);
  });

  it('Ruling 525: a firm without prices (the review demo) shows every card as price on request', async () => {
    const ask = { price: { amountInclGst: null, from: null } };
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1, ask), card(2, ask), card(3, ask)])] });
    await open('#products?category=IT&group=laptops');
    for (const n of [1, 2, 3])
      expect(
        (await screen.findByRole('link', { name: new RegExp(`^Nimbus Book ${n} `) })).closest('li'),
      ).toHaveTextContent('Price on request');
    expect(visible()).not.toMatch(/₹/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('brand chips with counts filter the list and Show all pages on', async () => {
    const first = Array.from({ length: 25 }, (_, i) => card(i + 1));
    f.api({
      [`GET ${LAPTOPS}`]: [catList(first, { total: 27, nextCursor: 'c1' })],
      [`GET ${LAPTOPS}&cursor=c1`]: [catList([card(26), card(27)], { total: 27 })],
      [`GET ${LAPTOPS}&brand=orbit`]: [catList([card(30, { brand: 'Orbit' })])],
    });
    const user = await open('#products?category=IT&group=laptops');
    expect(await screen.findByRole('button', { name: 'Show all' })).toBeInTheDocument();
    expect(screen.queryByText(/Showing \d+ of/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /Nimbus Book \d+ i5/ })).toHaveLength(27),
    );
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();

    const chips = within(screen.getByRole('group', { name: 'Brands' }));
    expect(chips.getByRole('button', { name: /All brands/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const orbit = chips.getByRole('button', { name: /Orbit/ });
    expect(orbit).toHaveTextContent('5');
    await user.click(orbit);
    expect(await screen.findByRole('link', { name: /Nimbus Book 30/ })).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?category=IT&group=laptops&brand=orbit');
    expect(
      within(screen.getByRole('group', { name: 'Brands' })).getByRole('button', { name: /Orbit/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('price sorts are offered only to roles that see prices', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([card(1)])],
      [`GET ${LAPTOPS}&sort=price_asc`]: [catList([card(2)])],
    });
    const user = await open('#products?category=IT&group=laptops');
    const sort = await screen.findByRole('combobox', { name: 'Sort by' });
    const values = within(sort)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['newest', 'bestseller', 'offers', 'name', 'price_asc', 'price_desc']);
    // Ruling 413: the new orders, with their words.
    expect(within(sort).getByRole('option', { name: 'Bestsellers' })).toHaveValue('bestseller');
    expect(within(sort).getByRole('option', { name: 'Offers first' })).toHaveValue('offers');
    await user.selectOptions(sort, 'price_asc');
    expect(await screen.findByRole('link', { name: /Nimbus Book 2 / })).toBeInTheDocument();
    cleanup();

    f.api({ [`GET ${LAPTOPS}`]: [catList([plainCard(1)])] });
    await open('#products?category=IT&group=laptops', as('accounts'));
    const s2 = await screen.findByRole('combobox', { name: 'Sort by' });
    expect(
      within(s2)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(['newest', 'bestseller', 'offers', 'name']);
  });

  it('Ruling 413: Bestsellers and Offers first ask the API for that order, for a role without prices too', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [catList([plainCard(1)])],
      [`GET ${LAPTOPS}&sort=bestseller`]: [catList([plainCard(2)])],
      [`GET ${LAPTOPS}&sort=offers`]: [catList([plainCard(3)])],
    });
    const user = await open('#products?category=IT&group=laptops', as('viewer'));
    const sort = await screen.findByRole('combobox', { name: 'Sort by' });
    await user.selectOptions(sort, 'bestseller');
    expect(await screen.findByRole('link', { name: /Nimbus Book 2 / })).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?category=IT&group=laptops&sort=bestseller');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'offers');
    expect(await screen.findByRole('link', { name: /Nimbus Book 3 / })).toBeInTheDocument();
    expect(visible()).not.toMatch(/₹/);
  });

  it('a refused price order reloads in the default order and hides the price orders', async () => {
    f.api({
      [`GET ${LAPTOPS}&sort=price_desc`]: [apiError(400, 'price_sort_unavailable')],
      [`GET ${LAPTOPS}`]: [catList([plainCard(1, { priceWithheld: 'stale' })])],
    });
    await open('#products?category=IT&group=laptops&sort=price_desc');
    expect(await screen.findByText('Price order cannot be shown right now')).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?category=IT&group=laptops');
    expect(
      (await screen.findByRole('link', { name: /^Nimbus Book 1 / })).closest('li'),
    ).toHaveTextContent('Prices are being updated');
    const sort = screen.getByRole('combobox', { name: 'Sort by' });
    expect(
      within(sort)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(['newest', 'bestseller', 'offers', 'name']);
    expect(visible()).not.toMatch(/could not be loaded/);
  });

  it('Show all fetches page after page; a failed page stops it and the button asks again', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => card(from + i));
    f.api({
      [`GET ${LAPTOPS}`]: [catList(page(1, 25), { total: 60, nextCursor: 'c1' })],
      [`GET ${LAPTOPS}&cursor=c1`]: [catList(page(26, 25), { total: 60, nextCursor: 'c2' })],
      [`GET ${LAPTOPS}&cursor=c2`]: [apiError(500, 'boom'), catList(page(51, 10), { total: 60 })],
    });
    const user = await open('#products?category=IT&group=laptops');
    await user.click(await screen.findByRole('button', { name: 'Show all' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('More products could not be loaded');
    expect(screen.getAllByRole('link', { name: /Nimbus Book \d+ i5/ })).toHaveLength(50);
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /Nimbus Book \d+ i5/ })).toHaveLength(60),
    );
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('Show all of a very long rest loads the next page only as the end nears the screen', async () => {
    let seen: ((es: { isIntersecting: boolean }[]) => void) | null = null;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (es: { isIntersecting: boolean }[]) => void) {
          seen = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const first = Array.from({ length: 25 }, (_, i) => card(i + 1));
      f.api({
        [`GET ${LAPTOPS}`]: [catList(first, { total: 450, nextCursor: 'c1' })],
        [`GET ${LAPTOPS}&cursor=c1`]: [catList([card(26)], { total: 450, nextCursor: 'c2' })],
        [`GET ${LAPTOPS}&cursor=c2`]: [catList([card(27)], { total: 450 })],
      });
      const user = await open('#products?category=IT&group=laptops');
      await user.click(await screen.findByRole('button', { name: 'Show all' }));
      await waitFor(() => expect(seen).not.toBeNull());
      expect(f.sent('GET', `${LAPTOPS}&cursor=c1`)).toHaveLength(0);
      act(() => seen!([{ isIntersecting: true }]));
      await waitFor(() => expect(f.sent('GET', `${LAPTOPS}&cursor=c1`)).toHaveLength(1));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('price orders are hidden once a card shows a withheld price', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1), plainCard(2, { priceWithheld: 'stale' })])] });
    await open('#products?category=IT&group=laptops');
    const sort = await screen.findByRole('combobox', { name: 'Sort by' });
    expect(
      within(sort)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(['newest', 'bestseller', 'offers', 'name']);
    expect(screen.queryByText('Price order cannot be shown right now')).toBeNull();
  });

  it('show more after the list changed under the cursor starts again from page 1', async () => {
    const first = Array.from({ length: 25 }, (_, i) => card(i + 1));
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList(first, { total: 27, nextCursor: 'c1' }),
        catList(first.slice(0, 24), { total: 24 }),
      ],
      [`GET ${LAPTOPS}&cursor=c1`]: [apiError(400, 'bad_cursor')],
    });
    const user = await open('#products?category=IT&group=laptops');
    await user.click(await screen.findByRole('button', { name: 'Show all' }));
    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /Nimbus Book \d+ i5/ })).toHaveLength(24),
    );
    expect(f.sent('GET', LAPTOPS)).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a photo that fails to load shows the neutral glyph', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1)])] });
    await open('#products?category=IT&group=laptops');
    // Ruling 386: a single result is a wide row; its photo link repeats the name link, so it is
    // hidden from screen readers and the photo carries no alt of its own.
    const row = (await screen.findByRole('link', { name: /^Nimbus Book 1 / })).closest('li')!;
    const img = row.querySelector('img')!;
    fireEvent.error(img);
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('.ph-glyph')).not.toBeNull();
  });

  it('a price sort typed into the address by a viewer is not sent', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([plainCard(1)])] });
    await open('#products?category=IT&group=laptops&sort=price_desc&firm=x', as('viewer'));
    expect(await screen.findByRole('link', { name: /^Nimbus Book 1 / })).toBeInTheDocument();
    expect(f.sent('GET', LAPTOPS)).toHaveLength(1);
  });

  it('no results says so and asks for fewer words', async () => {
    f.api({ 'GET /catalogue/products?q=zzz%20qqq': [catList([], { facets: { brands: [] } })] });
    await open('#products?q=zzz%20qqq');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Results for “zzz qqq”' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/No products match/)).toBeInTheDocument();
  });
});

describe('catalogue: product page', () => {
  it('product page shows specs and no indicative note', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct()] });
    await open(`#product/${PID(1)}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Nimbus Book 1 i5 16GB 512GB' }),
    ).toBeInTheDocument();
    const price = screen.getByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent('₹54,990');
    expect(price).toHaveTextContent('incl. GST');
    expect(price).not.toHaveTextContent(/Indicative|invoice price/);
    expect(price).toHaveTextContent('Price since 01-11-2026');

    const specs = within(screen.getByRole('table', { name: 'Specifications' }));
    const row = (h: string) => specs.getByRole('rowheader', { name: h }).closest('tr');
    expect(row('Brand')).toHaveTextContent('Nimbus');
    expect(row('Category')).toHaveTextContent('IT');
    expect(row('Product type')).toHaveTextContent('Laptops');
    expect(row('Model')).toHaveTextContent('NB-1');
    expect(row('Part number')).toHaveTextContent('PN-0001');
    expect(row('Warranty')).toHaveTextContent('1 year onsite');

    // gallery: a full photo per slide and one button per photo
    expect(screen.getAllByRole('img', { name: 'Nimbus Book 1 i5 16GB 512GB' })[0]).toHaveAttribute(
      'src',
      `/v1/catalogue/photos/${PH(1)}?size=full`,
    );
    expect(screen.getAllByRole('button', { name: /Photo \d of 2/ }).length).toBeGreaterThan(0);

    const help = screen.getByRole('link', { name: /Need details\? Call GroNext/ });
    expect(help.getAttribute('href')).toMatch(/^tel:/);
    expect(screen.getByRole('link', { name: /Laptops/ })).toHaveAttribute(
      'href',
      '#products?category=IT&group=laptops',
    );
    // no buy, cart or quantity controls
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(visible()).not.toMatch(/cart|buy|order|quantity|wishlist/i);
  });

  it('the back link returns to where the product was opened from (Ruling 299)', async () => {
    f.api({
      'GET /catalogue/products?q=nimbus': [catList([card(1)])],
      [`GET /catalogue/products/${PID(1)}`]: [catProduct(), catProduct()],
      'GET /catalogue/home': [catHome()],
    });
    const user = await open('#products?q=nimbus');
    await user.click(await screen.findByRole('link', { name: /Nimbus Book 1 i5/ }));
    await screen.findByRole('heading', { level: 1, name: 'Nimbus Book 1 i5 16GB 512GB' });
    // Ruling 450: the back link reads "Back to …"
    const back = main().getByRole('link', { name: 'Back to Results for “nimbus”' });
    expect(back).toHaveAttribute('href', '#products?q=nimbus');
    expect(main().queryByRole('link', { name: 'Laptops' })).toBeNull();
    await user.click(back);
    expect(await screen.findByRole('link', { name: /Nimbus Book 1 i5/ })).toBeInTheDocument();
    expect(window.location.hash).toBe('#products?q=nimbus');
    // from Home: back to Home
    window.location.hash = '';
    await screen.findByRole('heading', { name: 'Home' });
    window.location.hash = `#product/${PID(1)}`;
    await screen.findByRole('heading', { level: 1, name: 'Nimbus Book 1 i5 16GB 512GB' });
    expect(await main().findByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '#');
  });

  it('gallery dots jump without gliding when less motion is asked for', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((q: string) => ({
        matches: q.includes('reduce'),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      })),
    );
    const scrolls: ScrollToOptions[] = [];
    const proto = HTMLElement.prototype as { scrollTo?: unknown };
    const had = proto.scrollTo;
    proto.scrollTo = function (o: ScrollToOptions) {
      scrolls.push(o);
    };
    try {
      f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct()] });
      const user = await open(`#product/${PID(1)}`);
      await screen.findByRole('heading', { level: 1, name: 'Nimbus Book 1 i5 16GB 512GB' });
      await user.click(screen.getAllByRole('button', { name: 'Photo 2 of 2' })[0]!);
      expect(scrolls.at(-1)?.behavior).toBe('auto');
    } finally {
      proto.scrollTo = had;
    }
  });

  it('price on request and the non-price line on the product page', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ price: { amountInclGst: null, from: null } }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const price = await screen.findByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent('Price on request');
    expect(price).not.toHaveTextContent('₹');
    cleanup();

    const body = catProduct().body as { data: Record<string, unknown>; asOf: string };
    const { price: _p, ...data } = body.data;
    void _p;
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [ok({ data, asOf: body.asOf })] });
    await open(`#product/${PID(1)}`, as('viewer'));
    expect(await screen.findByText('Prices are not shown on this login')).toBeInTheDocument();
    expect(visible()).not.toMatch(/₹|Indicative|Price (from|since)/);
  });

  it('an unknown product: the standard empty state with Go to Shop (review P1 point 41)', async () => {
    f.api({
      [`GET /catalogue/products/${PID(9)}`]: [
        { status: 404, body: { error: { code: 'not_found', message: 'x', requestId: 'r' } } },
      ],
    });
    await open(`#product/${PID(9)}`);
    expect(await screen.findByRole('heading', { name: 'Product not found' })).toBeInTheDocument();
    expect(screen.getByText('It may have been removed.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Shop' })).toHaveAttribute('href', '#shop');
    expect(screen.queryByText('This product is not in the catalogue.')).toBeNull();
  });

  it('an old catalogue shows a quiet updated note', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [catProduct({}, '2026-11-20T03:30:00.000Z')],
    });
    await open(`#product/${PID(1)}`);
    expect(await screen.findByText('Catalogue updated 20-11-2026, 09:00')).toBeInTheDocument();
  });
});

describe('catalogue: copy', () => {
  it('no banned commerce words on catalogue pages', async () => {
    for (const role of ['owner', 'viewer'] as const) {
      const priced = role === 'owner';
      const c = (n: number, over: Record<string, unknown> = {}) =>
        priced ? card(n, over) : plainCard(n, over);
      f.api({
        'GET /catalogue/home': [
          catHome({ newLaunches: [c(1, { isNew: true })], boughtBefore: [c(3)] }),
        ],
        [`GET ${LAPTOPS}`]: [
          catList([
            c(1, { isNew: true }),
            priced ? card(2, { price: { amountInclGst: null, from: null } }) : plainCard(2),
            priced ? plainCard(4, { priceWithheld: 'stale' }) : plainCard(4),
          ]),
        ],
        [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      });
      for (const hash of [
        '#',
        '#shop',
        '#shop/SDA',
        '#products?category=IT&group=laptops',
        `#product/${PID(1)}`,
        '#bought',
      ]) {
        await open(hash, as(role));
        await waitFor(() => expect(visible()).toMatch(/Nimbus|Laptops|Small domestic appliances/));
        expect(visible(), `${role} ${hash}`).not.toMatch(BANNED_CATALOGUE_WORDS);
        expect(visible(), `${role} ${hash}`).not.toMatch(/dealer/i);
        cleanup();
      }
    }
  });
});

describe('catalogue: home rails', () => {
  it('home rails render nothing when empty', async () => {
    f.api({
      'GET /catalogue/home': [catHome({ categories: [], newLaunches: [], boughtBefore: [] })],
    });
    await open('#');
    await waitFor(() => expect(f.sent('GET', '/catalogue/home')).toHaveLength(1));
    // let the reply land
    await screen.findByRole('heading', { name: 'Home', level: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('heading', { name: 'Shop by category' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'New launches' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Buy again' })).toBeNull();
    cleanup();

    f.api({ 'GET /catalogue/home': [notSynced] });
    await open('#');
    await waitFor(() => expect(f.sent('GET', '/catalogue/home')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('heading', { name: 'Shop by category' })).toBeNull();
    expect(screen.queryByText('The catalogue is being set up.')).toBeNull();
  });

  it('home shows buy again (review P1 point 8), shop by category and new launches', async () => {
    f.api({ 'GET /catalogue/home': [catHome()] });
    await open('#');
    const cats = await screen.findByRole('region', { name: 'Shop by category' });
    const tiles = within(cats).getAllByRole('listitem');
    // top groups by count, at most nine
    expect(tiles.map((t) => t.textContent)).toEqual([
      expect.stringContaining('Laptops'),
      expect.stringContaining('Monitors'),
      expect.stringContaining('Refrigerators'),
    ]);
    expect(within(cats).getByRole('link', { name: 'See all' })).toHaveAttribute('href', '#shop');

    const fresh = screen.getByRole('region', { name: 'New launches' });
    expect(within(fresh).getAllByRole('link', { name: /Nimbus Book/ })).toHaveLength(2);
    expect(within(fresh).getByRole('link', { name: 'See all' })).toHaveAttribute(
      'href',
      '#products?sort=newest',
    );
    const bought = screen.getByRole('region', { name: 'Buy again' });
    expect(within(bought).getByRole('link', { name: /Nimbus Book 3/ })).toHaveAttribute(
      'href',
      `#product/${PID(3)}`,
    );
    expect(within(bought).getByRole('link', { name: 'See all' })).toHaveAttribute(
      'href',
      '#bought',
    );
  });

  it('home rails and the Bought before page show the price the API sends (Ruling 115)', async () => {
    f.api({
      'GET /catalogue/home': [
        catHome({ newLaunches: [card(1, { isNew: true })], boughtBefore: [card(3)] }),
      ],
    });
    await open('#');
    const fresh = await screen.findByRole('region', { name: 'New launches' });
    expect(fresh).toHaveTextContent('₹54,990');
    expect(screen.getByRole('region', { name: 'Buy again' })).toHaveTextContent('₹54,990');
    // Home asks for no product list
    expect(f.sent('GET', LAPTOPS)).toHaveLength(0);
    cleanup();

    await open('#bought');
    expect(await screen.findByRole('link', { name: /Nimbus Book 3/ })).toHaveTextContent('₹54,990');
    expect(screen.queryByText(/Open a product to see its price/)).toBeNull();
    cleanup();
    f.api({ 'GET /catalogue/home': [catHome()] });
    await open('#bought', as('viewer'));
    expect(await screen.findByText('Prices are not shown on this login')).toBeInTheDocument();
    expect(visible()).not.toMatch(/₹/);
  });

  it('bought before is per firm: a firm switch drops it', async () => {
    const two = me({
      firms: [
        { ...FIRM_A, role: 'owner' },
        { ...FIRM_B, role: 'owner' },
      ],
    });
    f.api({ 'GET /catalogue/home': [catHome()] });
    const user = await open('#bought', two);
    expect(await screen.findByRole('link', { name: /Nimbus Book 3/ })).toBeInTheDocument();
    const b = held(catHome({ boughtBefore: [card(8)] }));
    f.api({
      'POST /me/firm': [ok({ firm: FIRM_B, role: 'owner' })],
      'GET /me': [ok({ ...two, firm: { ...FIRM_B, code: 'C-DEV-0002' } })],
      'GET /catalogue/home': [b.reply],
    });
    // review P1 point 12: the firm strip is on Home, not on the bought list (Ruling 433: a
    // computer has the band's control on every page)
    expect(document.querySelector('.firm-strip')).toBeNull();
    expect(document.querySelectorAll('button.firm-line')).toHaveLength(1);
    window.location.hash = '#';
    await user.click(
      (await screen.findAllByRole('button', { name: /Switch Business Partner$/ }))[0]!,
    );
    await user.click(screen.getByRole('button', { name: (n) => n.startsWith(`${FIRM_B.name},`) }));
    await waitFor(() => expect(screen.getByRole('banner')).toHaveTextContent(FIRM_B.name));
    window.location.hash = '#bought';
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: /Nimbus Book 3/ })).toBeNull();
    b.release();
    expect(await screen.findByRole('link', { name: /Nimbus Book 8/ })).toBeInTheDocument();
  });
});
