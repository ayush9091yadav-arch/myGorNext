// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_OFFER_WORDS, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  BUNDLE,
  FIRM_A,
  OID,
  PID,
  card,
  catHome,
  catList,
  catOffer,
  catOffers,
  catProduct,
  fakeApi,
  me,
  offerCard,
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

const main = () => within(screen.getByRole('main'));
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));
const visible = () => document.body.textContent ?? '';

const OFFERS = [
  offerCard(1),
  offerCard(2, { title: 'Nimbus UPI cashback', type: 'upi_cashback', headline: '₹1,000 cashback' }),
  offerCard(3, {
    brand: { slug: 'orbit', name: 'Orbit' },
    category: 'CE',
    title: 'Orbit TV exchange support',
    type: 'exchange',
    audience: 'partners',
    headline: 'Exchange offer',
    validTo: '2026-12-10',
  }),
];

describe('offers: home and shop', () => {
  it('home rails show bundles, no brand offers, and nothing when empty', async () => {
    f.api({
      'GET /catalogue/home': [
        catHome({ offers: OFFERS, bundles: [plainCard(7, { bundle: BUNDLE, offerCount: 1 })] }),
      ],
    });
    await open('#');
    // Ruling 344 (owner 23-11): brand offers are not on Home, even when there are live offers
    await screen.findByRole('region', { name: 'Bundles' });
    expect(screen.queryByRole('region', { name: 'Customer offers' })).toBeNull();
    expect(visible()).not.toContain('Nimbus festive card cashback');

    const bundles = screen.getByRole('region', { name: 'Bundles' });
    expect(within(bundles).getByRole('link', { name: 'See all' })).toHaveAttribute(
      'href',
      '#products?has=bundle',
    );
    const b = within(bundles).getByRole('link', { name: /Nimbus Book 7/ });
    expect(b).toHaveTextContent('Bundle');
    expect(b).toHaveTextContent('+ Laptop bag + 2 × Wireless mouse');
    // Ruling 441: one badge a card; Bundle outranks the customer offer
    expect(b).not.toHaveTextContent('Customer offer');
    // rail order (Rulings 127, 344; review P1 point 8): buy again, shop by category, bundles, new launches
    const order = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
      .filter((t) =>
        ['Shop by category', 'Brand offers', 'New launches', 'Bundles', 'Buy again'].includes(
          t ?? '',
        ),
      );
    expect(order).toEqual(['Buy again', 'Shop by category', 'Bundles', 'New launches']);
    expect(visible()).not.toMatch(BANNED_OFFER_WORDS);
    cleanup();

    f.api({ 'GET /catalogue/home': [catHome()] });
    await open('#');
    await screen.findByRole('region', { name: 'New launches' });
    expect(screen.queryByRole('region', { name: 'Customer offers' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Bundles' })).toBeNull();
    // Ruling 419: the Home shortcut row always offers Brand offers and Bundles as ways in; the
    // rails themselves say nothing of them when empty.
    const rails = [...document.querySelectorAll('.home > :not(.hh)')].map((x) => x.textContent);
    expect(rails.join(' ')).not.toMatch(/brand offer|bundle/i);
  });

  it('shop shows offer and bundle links only when there are any', async () => {
    f.api({
      'GET /catalogue/home': [
        catHome({ offers: OFFERS, bundles: [plainCard(7, { bundle: BUNDLE })] }),
      ],
    });
    await open('#shop');
    const links = await screen.findByRole('list', { name: 'Bundles and customer offers' });
    expect(within(links).getByRole('link', { name: /Customer offers/ })).toHaveAttribute(
      'href',
      '#offers',
    );
    // review P0 point 24: Bundles first, both under the category content, never Shop's top
    expect(
      within(links)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['#products?has=bundle', '#offers']);
    expect(
      document.querySelector('.shop-menu')!.compareDocumentPosition(links) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(links).getByRole('link', { name: /Bundles/ })).toHaveAttribute(
      'href',
      '#products?has=bundle',
    );
    cleanup();

    f.api({ 'GET /catalogue/home': [catHome({ offers: OFFERS })] });
    await open('#shop');
    const only = await screen.findByRole('list', { name: 'Bundles and customer offers' });
    expect(within(only).queryByRole('link', { name: /Bundles/ })).toBeNull();
    cleanup();

    f.api({ 'GET /catalogue/home': [catHome()] });
    await open('#shop');
    await screen.findByRole('navigation', { name: 'Categories' });
    expect(screen.queryByRole('list', { name: 'Bundles and customer offers' })).toBeNull();
    expect(visible()).not.toMatch(/brand offer|bundle/i);
  });
});

describe('offers: pages', () => {
  it('offers page lists every offer brand by brand and filters by category', async () => {
    f.api({
      'GET /catalogue/offers': [catOffers(OFFERS)],
      'GET /catalogue/offers?category=CE': [
        catOffers([OFFERS[2]], { brands: [{ slug: 'orbit', name: 'Orbit', count: 1 }] }),
      ],
    });
    const user = await open('#offers');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Customer offers' }),
    ).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');
    // The heading can render before the offers arrive: wait for them (flaked under a full gate).
    // one grid of every offer (no section per brand), brand by brand, each card with its brand
    const grid = await screen.findByRole('list', { name: 'Customer offers' });
    const cards = within(grid).getAllByRole('link');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent('Nimbus');
    expect(cards[1]).toHaveTextContent('Nimbus');
    expect(cards[2]).toHaveTextContent('Orbit');
    expect(cards[2]).toHaveTextContent('Ends 10-12-2026');
    expect(screen.queryByRole('region', { name: 'Nimbus' })).toBeNull();
    const cats = within(screen.getByRole('group', { name: 'Categories' }));
    expect(cats.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All',
      'IT 2',
      'Consumer electronics 1',
    ]);
    await user.click(cats.getByRole('button', { name: /Consumer electronics/ }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Customer offers' })).getAllByRole('link'),
      ).toHaveLength(1),
    );
    expect(window.location.hash).toBe('#offers?category=CE');
    expect(
      within(screen.getByRole('list', { name: 'Customer offers' })).getByRole('link'),
    ).toHaveTextContent('Orbit');
    expect(visible()).not.toMatch(BANNED_OFFER_WORDS);
  });

  it('no live offers: the plain line and a Browse Shop link, no redirect', async () => {
    f.api({ 'GET /catalogue/offers': [catOffers([], { brands: [] })] });
    await open('#offers');
    const line = await screen.findByText(/No customer offers right now\./);
    expect(within(line).getByRole('link', { name: 'Browse Shop' })).toHaveAttribute(
      'href',
      '#shop',
    );
    expect(window.location.hash).toBe('#offers');
  });

  it('offer page shows benefits, dates, the brand terms line and its products', async () => {
    f.api({
      [`GET /catalogue/offers/${OID(1)}`]: [catOffer()],
      [`GET /catalogue/products?offer=${OID(1)}`]: [
        catList([card(1), card(2)], { total: 3, nextCursor: 'x' }),
      ],
    });
    await open(`#offer/${OID(1)}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Nimbus festive card cashback 1' }),
    ).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');
    const m = main();
    // dates box: Starts / Ends, and the one valid-dates line
    const dates = m.getByRole('complementary', { name: 'Offer dates' });
    expect(within(dates).getByText('01-11-2026')).toBeInTheDocument();
    expect(within(dates).getByText('30-11-2026')).toBeInTheDocument();
    expect(m.getByText('Valid 01-11-2026 to 30-11-2026')).toBeInTheDocument();
    expect(m.getByRole('link', { name: 'Visit the Nimbus Store' })).toBeInTheDocument();
    // what the offer gives, as the customer sees it: banks, the cashback, the bill, the EMI;
    // the figures are the offer's own (no price after cashback)
    const text = m.getByRole('region', { name: 'What the offer gives' }).textContent ?? '';
    expect(text).toContain('Bank One');
    expect(text).toContain('Bank Two');
    expect(text).toContain('₹3,000');
    expect(text).toContain('cashback');
    expect(text).toContain('on bills from ₹40,000');
    expect(text).toContain('No-cost EMI');
    expect(text).toContain('3, 6 or 9 months');
    expect(text).toContain('Till 25 Nov');
    expect(m.getByText('Tell customers paying by card.')).toBeInTheDocument();
    expect(m.getByText("Nimbus's offer. Nimbus's terms and dates apply.")).toBeInTheDocument();
    const products = await screen.findByRole('region', { name: 'Products in this offer' });
    expect(within(products).getAllByRole('link', { name: /Nimbus Book/ })).toHaveLength(2);
    expect(within(products).getByRole('link', { name: /See all 3/ })).toHaveAttribute(
      'href',
      `#products?offer=${OID(1)}`,
    );
    expect(within(products).getAllByText('₹54,990')).toHaveLength(2);
    expect(visible()).not.toMatch(BANNED_OFFER_WORDS);
  });

  it('an offer that is not running says so', async () => {
    f.api({
      [`GET /catalogue/offers/${OID(9)}`]: [
        { status: 404, body: { error: { code: 'not_found', message: 'x', requestId: 'r' } } },
      ],
    });
    await open(`#offer/${OID(9)}`);
    expect(await screen.findByText('This offer is not running now.')).toBeInTheDocument();
  });

  it('#offer route opens under the Shop tab', async () => {
    f.api({ 'GET /catalogue/offers': [catOffers(OFFERS)] });
    await open('#offer/not-a-uuid');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Customer offers' }),
    ).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Shop' })).toHaveAttribute('aria-current', 'page');
  });

  it('the bundles and offer lists are product lists with their own titles', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?has=bundle': [catList([card(7, { bundle: BUNDLE })])],
    });
    await open('#products?has=bundle');
    expect(await screen.findByRole('heading', { level: 1, name: 'Bundles' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Nimbus Book 7/ }).closest('li')).toHaveTextContent(
      '+ Laptop bag + 2 × Wireless mouse',
    );
  });
});

describe('offers: product page', () => {
  it('product page shows the bundle and its offers; nothing when none', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ bundle: BUNDLE, offerCount: 2, offers: [OFFERS[0], OFFERS[1]] }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const bundle = await screen.findByRole('region', { name: 'Sold as a bundle' });
    expect(
      within(bundle)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['This product', 'Laptop bag', '2 × Wireless mouse']);
    // offers from an older API (no lines): each headline, then See all offers
    const offers = screen.getByRole('region', { name: 'Offers for your customer' });
    expect(document.querySelector('.pp-buy')!.contains(offers)).toBe(false);
    const rows = within(offers).getAllByRole('link');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAttribute('href', `#offer/${OID(1)}`);
    expect(rows[0]).toHaveTextContent('Up to ₹3,000 cashback');
    expect(rows[2]).toHaveTextContent('See all offers');
    expect(visible()).not.toMatch(BANNED_OFFER_WORDS);
    cleanup();

    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct()] });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Sold as a bundle' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Offers for your customer' })).toBeNull();
    expect(visible()).not.toMatch(/bundle|brand offer/i);
  });

  it('bundle price label only when a price is shown', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct({ bundle: BUNDLE })] });
    await open(`#product/${PID(1)}`, as('purchaser'));
    const price = await screen.findByRole('region', { name: 'Price' });
    expect(price).toHaveTextContent('Bundle price');
    expect(price).toHaveTextContent('₹54,990');
    cleanup();

    const { price: _p, ...plain } = catProduct({ bundle: BUNDLE }).body as {
      data: Record<string, unknown>;
    } & { price?: unknown };
    void _p;
    const data = { ...(plain as { data: Record<string, unknown> }).data };
    delete data['price'];
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [ok({ data, asOf: '2026-11-20T05:45:00.000Z' })],
    });
    await open(`#product/${PID(1)}`, as('viewer'));
    await screen.findByRole('region', { name: 'Sold as a bundle' });
    expect(visible()).not.toContain('Bundle price');
    expect(visible()).toContain('Prices are not shown on this login');
  });
});

describe('review P1 42: the offer page', () => {
  const slab = (minBill: string, cardCashback: string, group = 'laptops', name = 'Laptops') => ({
    appliesTo: { kind: 'group', group: { slug: group, name } },
    upiCashback: null,
    upiNote: null,
    cardCashback,
    cardCashbackPct: null,
    cardLabel: 'Test Bank credit cards',
    emiType: null,
    emiTenures: null,
    banks: null,
    minBill,
    slabCashback: null,
    maxAmount: null,
    benefitText: null,
    validTo: null,
  });

  it('bill slabs as one table per bank group; Share copies the offer words and link', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share: undefined }));
    f.api({
      [`GET /catalogue/offers/${OID(1)}`]: [
        catOffer({
          lines: [
            slab('89999.00', '4000.00'),
            slab('49999.00', '2000.00'),
            slab('49999.00', '1500.00', 'aio', 'Aio'),
          ],
        }),
      ],
      [`GET /catalogue/products?offer=${OID(1)}`]: [catList([])],
    });
    const user = await open(`#offer/${OID(1)}`);
    await screen.findByRole('heading', { level: 1, name: 'Nimbus festive card cashback 1' });
    const table = screen.getByRole('table', { name: /Test Bank credit cards/ });
    const rows = within(table)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows).toEqual([
      'Bill ofNimbus LaptopsNimbus Aio',
      '₹49,999 or more₹2,000 cashback₹1,500 cashback',
      '₹89,999 or more₹4,000 cashback—',
    ]);
    // the tabled lines are not cards as well
    expect(screen.queryByText('On bills of ₹89,999 or more')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Share Nimbus festive card cashback 1' }));
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain(`https://my.gronext.in/#offer/${OID(1)}`);
    expect(copied).not.toMatch(/Buy for|net price/i);
    expect(visible()).not.toMatch(BANNED_OFFER_WORDS);
  });
});
