// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  PID,
  card,
  catList,
  catProduct,
  catSimilar,
  fakeApi,
  me,
  ok,
  plainCard,
} from './helpers/fake-api';

/** Ruling 387: the fuller product page (About this item, specs, rails) and the "#" warranty. */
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
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const NAME = 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
const price = (a: string) => ({ price: { amountInclGst: a, from: '2026-11-01' } });
const rail = (name: string) => screen.getByRole('region', { name });
const cardNames = (name: string) =>
  within(rail(name))
    .getAllByRole('link')
    .map((a) => a.getAttribute('href'))
    .filter((h) => h?.startsWith('#product/'));

describe('product page (Ruling 387)', () => {
  it('price role: About this item, no "#" warranty, and the rails without the product itself', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ name: NAME, warranty: '#', partNo: '', ...price('64000.00') }),
      ],
      'GET /catalogue/products?group=laptops': [
        catList([
          card(1, price('64000.00')),
          card(2, { brand: 'Orbit', ...price('64500.00') }),
          card(3, price('90000.00')),
          card(4, price('65000.00')),
        ]),
      ],
      'GET /catalogue/products?brand=nimbus': [
        catList([card(1), card(3), card(4), card(7, { name: 'Nimbus Tab 7' })]),
      ],
      // Ruling 415: the API's spec match, in its order.
      [`GET /catalogue/products/${PID(1)}/similar`]: [
        catSimilar([
          card(4, { ...price('65000.00'), why: 'Core 3 · 8 GB · 512 GB · 15.6"' }),
          card(2, { brand: 'Orbit', ...price('64500.00'), why: 'Core 3 · 8 GB · 256 GB · 15.6"' }),
          card(3, { ...price('90000.00'), why: null }),
        ]),
      ],
      'GET /catalogue/products?group=laptops&has=offer': [catList([card(1), card(2)])],
    });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1, name: NAME });

    const about = within(screen.getByRole('region', { name: 'About this item' }));
    expect(about.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Core 3 100U',
      '8Gb',
      '512Gb Ssd',
      '15.6" FHD',
      'Silver',
    ]);
    const specs = within(screen.getByRole('table', { name: 'All specifications' }));
    expect(specs.queryByRole('rowheader', { name: 'Warranty' })).toBeNull();
    expect(specs.queryByRole('rowheader', { name: 'Part number' })).toBeNull();
    expect(screen.getByRole('table', { name: 'All specifications' })).not.toHaveTextContent('#');

    // Similar (Ruling 415): the API's spec match in its order, each with its spec line.
    await screen.findByRole('region', { name: 'Products related to this item' });
    expect(cardNames('Products related to this item')).toEqual(
      [4, 2, 3].map((n) => `#product/${PID(n)}`),
    );
    expect(rail('Products related to this item')).toHaveTextContent(
      'Core 3 · 8 GB · 256 GB · 15.6"',
    );
    expect(
      within(rail('Products related to this item')).getByRole('link', { name: /See all/ }),
    ).toHaveAttribute('href', '#products?group=laptops');
    const brand = await screen.findByRole('region', { name: 'More from Nimbus' });
    expect(cardNames('More from Nimbus')?.[0]).toBe(`#product/${PID(7)}`);
    expect(within(brand).queryByRole('link', { name: /Nimbus Book 1 / })).toBeNull();
    // One card left after the product itself: no offers rail.
    expect(screen.queryByRole('region', { name: 'Customer offers in Laptops' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/MRP|% off|in stock|warehouse/i);
  });

  it('a role without prices gets the same sections and no figure anywhere', async () => {
    const body = catProduct({ name: NAME }).body as { data: Record<string, unknown>; asOf: string };
    const { price: _p, ...data } = body.data;
    void _p;
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [ok({ data, asOf: body.asOf })],
      'GET /catalogue/products?group=laptops': [
        catList([plainCard(1), plainCard(2), plainCard(3)]),
      ],
      'GET /catalogue/products?brand=nimbus': [catList([plainCard(1), plainCard(2)])],
      [`GET /catalogue/products/${PID(1)}/similar`]: [catSimilar([plainCard(2), plainCard(3)])],
      'GET /catalogue/products?group=laptops&has=offer': [
        catList([plainCard(5), plainCard(6), plainCard(1)]),
      ],
    });
    await open(`#product/${PID(1)}`, as('viewer'));
    await screen.findByRole('heading', { level: 1, name: NAME });
    expect(await screen.findByRole('region', { name: 'About this item' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'All specifications' })).getByRole('rowheader', {
        name: 'Warranty',
      }),
    ).toBeInTheDocument();
    await screen.findByRole('region', { name: 'Products related to this item' });
    expect(cardNames('Products related to this item')).toEqual(
      [2, 3].map((n) => `#product/${PID(n)}`),
    );
    // review P1 point 38: no "Customer offers in <group>" rail at the foot
    expect(screen.queryByRole('region', { name: 'Customer offers in Laptops' })).toBeNull();
    // One card besides the product itself: the brand rail is left out.
    expect(screen.queryByRole('region', { name: 'More from Nimbus' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/₹|Buy for/);
    expect(screen.getByText('Prices are not shown on this login')).toBeInTheDocument();
  });
});
