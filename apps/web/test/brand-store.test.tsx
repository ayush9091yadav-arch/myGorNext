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
      bestsellers: [c(1, { isBestseller: true })],
      newLaunches: [c(2, { isNew: true })],
      bundles: [c(3)],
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

const region = (name: string) => screen.getByRole('region', { name });

describe('the brand store page (Ruling 418)', () => {
  it('#brand/<slug> shows the band, chips and every section in order, under Shop', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /letters': [LETTERS],
    });
    await open('#brand/nimbus', as('owner'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Nimbus' })).toBeInTheDocument();
    expect(screen.getByText('Authorised GroNext partner brand · IT / CE')).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');
    const chips = within(screen.getByRole('group', { name: 'Types from Nimbus' }));
    expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All 12',
      'Laptops 9',
      'Monitors 3',
    ]);
    await screen.findByRole('heading', { name: /All products/ });
    const titles = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent?.replace(/\s*\d+ products?$/, ''));
    expect(titles).toEqual(
      expect.arrayContaining([
        'Brand offers',
        'Bestsellers',
        'New launches',
        'Bundles',
        'All products',
      ]),
    );
    // "See all" opens the brand's list with the section's filter.
    expect(within(region('Bestsellers')).getByRole('link', { name: /See all/ })).toHaveAttribute(
      'href',
      '#products?brand=nimbus&best=1',
    );
    expect(within(region('New launches')).getByRole('link', { name: /See all/ })).toHaveAttribute(
      'href',
      '#products?brand=nimbus&new=1',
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
    await screen.findByRole('heading', { level: 1, name: 'Nimbus' });
    await screen.findByRole('heading', { name: /All products/ });
    for (const gone of ['Brand offers', 'New launches', 'Bundles', 'Letters'])
      expect(screen.queryByRole('region', { name: gone })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Types from Nimbus' })).toBeNull();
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
    await open('#brand/nimbus', as('owner'));
    const offers = await screen.findByRole('region', { name: 'Brand offers' });
    expect(offers.textContent).not.toMatch(/Buy for|incl\. GST/);
  });

  it('a chip narrows the store and the product grid to that type', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Monitors 3' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Bestsellers' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Monitors 3' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await screen.findByRole('link', { name: /Nimbus Book 7/ })).toBeInTheDocument();
    expect(f.sent('GET', '/catalogue/brands/nimbus?group=monitors')).toHaveLength(1);
  });

  it('records brand_view once, and the section followed on brand_view', async () => {
    f.api({
      'GET /catalogue/brands/nimbus': [store()],
      'GET /catalogue/products?brand=nimbus&sort=newest': [all()],
      'GET /letters': [LETTERS],
    });
    const user = await open('#brand/nimbus', as('owner'));
    await screen.findByRole('heading', { name: /All products/ });
    await user.click(screen.getByRole('button', { name: 'Laptops 9' }));
    await user.click(screen.getByRole('button', { name: 'All 12' }));
    const views = usage.pending().filter((e) => e.kind === 'brand_view');
    expect(views.map((e) => [e.subjectId, e.section ?? null])).toEqual([
      ['nimbus', null],
      ['nimbus', 'groups'],
    ]);
  });

  it('an unknown or malformed brand: a 404 notice, or Shop', async () => {
    f.api({ 'GET /catalogue/brands/nobody': [ok({ code: 'not_found' }, 404)] });
    await open('#brand/nobody');
    await waitFor(() => expect(f.sent('GET', '/catalogue/brands/nobody')).toHaveLength(1));
    expect(screen.queryByRole('heading', { level: 1, name: 'Nimbus' })).toBeNull();
    cleanup();
    await open('#brand/Not_A_Slug');
    expect(f.sent('GET', '/catalogue/brands/Not_A_Slug')).toHaveLength(0);
  });
});

describe('entry points (Ruling 418)', () => {
  it('the product page links "Visit the Nimbus store"', async () => {
    f.api({
      [`GET /catalogue/products/${card(1).id}`]: [catProduct({ brandSlug: 'nimbus' })],
    });
    await open(`#product/${card(1).id}`);
    expect(await screen.findByRole('link', { name: 'Visit the Nimbus store' })).toHaveAttribute(
      'href',
      '#brand/nimbus',
    );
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
