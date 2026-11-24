// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_ORDER_WORDS, catalogueBannedWords, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import {
  FIRM_A,
  PH,
  PID,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  ok,
} from './helpers/fake-api';

// Ruling 400: the Wish List and Saved for later on the web. Synthetic products and figures only.

const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:45:00.000Z';
const ROW = (n: number) => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LINE = (n: number) => `6f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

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

const as = (role: Role, ordering = true): Me =>
  me({
    role,
    firms: [{ ...FIRM_A, role }],
    features: { deliveries: false, messages: false, ordering },
  });

async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const main = () => within(screen.getByRole('main'));
const visible = () => document.body.textContent ?? '';
const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));

const product = (n: number) => ({
  id: PID(n),
  name: `Nimbus Book ${n} i5 16GB 512GB`,
  brand: 'Nimbus',
  model: `NB-${n}`,
  category: 'IT',
  photo: { id: PH(n) },
});
const item = (n: number, over: Record<string, unknown> = {}) => ({
  id: ROW(n),
  product: product(n),
  listed: true,
  price: { amountInclGst: '54990.00', from: '2026-11-01' },
  addedAt: AS_OF,
  ...over,
});
const gone = (n: number) => ({
  id: ROW(n),
  product: { ...product(n), id: null, model: null, photo: null, category: 'OTHER' },
  listed: false,
  addedAt: AS_OF,
});
const list = (items: unknown[]) => ok({ data: { items }, asOf: AS_OF });
const line = (n: number, over: Record<string, unknown> = {}) => ({
  id: LINE(n),
  product: product(n),
  units: 2,
  unitPriceInclGst: '54990.00',
  lineTotalInclGst: '109980.00',
  priceWas: null,
  bundle: null,
  problem: null,
  ...over,
});
const cartOf = (lines: ReturnType<typeof line>[], saved: ReturnType<typeof line>[] = []) =>
  ok({
    data: {
      lines,
      units: lines.reduce((s, l) => s + l.units, 0),
      totalInclGst: lines.length > 0 ? '109980.00' : '0.00',
      ready: lines.length > 0,
      saved,
    },
    asOf: AS_OF,
  });

describe('#wishlist (Ruling 400)', () => {
  it('rows show photo, name, price and Add to cart; an unlisted product is Currently unavailable', async () => {
    f.api({
      'GET /cart': [cartOf([])],
      'GET /wishlist': [list([item(1), gone(2)])],
      'POST /cart/lines': [cartOf([line(1, { units: 1 })])],
      [`DELETE /wishlist/${ROW(2)}`]: [list([item(1)])],
    });
    const user = await open('#wishlist');
    await screen.findByRole('heading', { level: 1, name: 'Your Wish List' });
    const rows = within(await screen.findByRole('list', { name: 'Products on your Wish List' }));
    expect(rows.getByRole('link', { name: /Nimbus Book 1/ })).toHaveAttribute(
      'href',
      `#product/${PID(1)}`,
    );
    expect(visible()).toContain('₹54,990');
    expect(rows.getByText('Currently unavailable')).toBeInTheDocument();
    // The unlisted one has no product page and its Add to cart is disabled.
    expect(rows.queryByRole('link', { name: /Nimbus Book 2/ })).toBeNull();
    expect(rows.getByRole('button', { name: /Add Nimbus Book 2 .* to cart/ })).toBeDisabled();
    await user.click(rows.getByRole('button', { name: /Add Nimbus Book 1 .* to cart/ }));
    expect(await screen.findByText(/Added to your cart/)).toBeInTheDocument();
    expect(bodies('POST', '/cart/lines')).toEqual([{ productId: PID(1), units: 1 }]);
    await user.click(rows.getByRole('button', { name: /Remove Nimbus Book 2/ }));
    await screen.findByText(/^1 product$/);
    expect(screen.queryByText('Currently unavailable')).toBeNull();
  });

  it('Ruling 424: a row shows the key-spec line (whole specs); none when none was read', async () => {
    f.api({
      'GET /cart': [cartOf([])],
      'GET /wishlist': [
        list([
          item(1, { product: { ...product(1), specLine: 'Core i5 · 16 GB · 512 GB' } }),
          item(3),
        ]),
      ],
    });
    await open('#wishlist');
    const rows = await screen.findByRole('list', { name: 'Products on your Wish List' });
    const [one, three] = [...rows.querySelectorAll(':scope > li')];
    expect([...one!.querySelectorAll('.pc-spec .pc-w')].map((w) => w.textContent)).toEqual([
      'Core i5',
      '16 GB',
      '512 GB',
    ]);
    expect(three!.querySelector('.pc-spec')).toBeNull();
  });

  it('a role that cannot order keeps a list without Add to cart or a price', async () => {
    f.api({
      'GET /wishlist': [list([item(1, { price: undefined })])],
    });
    await open('#wishlist', as('viewer'));
    await screen.findByRole('link', { name: /Nimbus Book 1/ });
    expect(screen.queryByRole('button', { name: /to cart/ })).toBeNull();
    expect(visible()).not.toContain('₹');
    expect(screen.getByRole('button', { name: /Remove Nimbus Book 1/ })).toBeEnabled();
  });

  it('empty: says so and leads to the Shop; the account menu links the list', async () => {
    f.api({ 'GET /cart': [cartOf([])], 'GET /wishlist': [list([])] });
    const user = await open('#wishlist');
    expect(await screen.findByText('Your Wish List is empty.')).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Go to Shop' })).toHaveAttribute('href', '#shop');
    // The band's account menu (shown on a computer; jsdom has the phone layout, so hidden).
    await user.click(screen.getByRole('button', { name: 'You', hidden: true }));
    expect(screen.getByRole('link', { name: 'Your Wish List', hidden: true })).toHaveAttribute(
      'href',
      '#wishlist',
    );
    // The You page links it too (the phone's way in; review P1 point 59: the row is "Wish List").
    window.location.hash = '#account';
    expect(
      (await screen.findAllByRole('link', { name: 'Wish List' })).some(
        (a) => a.getAttribute('href') === '#wishlist',
      ),
    ).toBe(true);
  });
});

describe('the heart (Ruling 400)', () => {
  it('the product page adds to and removes from the Wish List', async () => {
    f.api({
      'GET /cart': [cartOf([])],
      'GET /catalogue/home': [catHome()],
      [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      'GET /wishlist': [list([])],
      'POST /wishlist': [list([item(1)])],
      [`DELETE /wishlist/${ROW(1)}`]: [list([])],
    });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1, name: /Nimbus Book 1/ });
    const add = await screen.findByRole('button', {
      name: /Add Nimbus Book 1 .* to your Wish List/,
    });
    expect(add).toHaveAttribute('aria-pressed', 'false');
    await user.click(add);
    const on = await screen.findByRole('button', {
      name: /Remove Nimbus Book 1 .* from your Wish List/,
    });
    expect(on).toHaveTextContent('On your Wish List');
    expect(on).toHaveAttribute('aria-pressed', 'true');
    expect(bodies('POST', '/wishlist')).toEqual([{ productId: PID(1) }]);
    expect(screen.getByRole('link', { name: 'See your Wish List' })).toHaveAttribute(
      'href',
      '#wishlist',
    );
    await user.click(on);
    await screen.findByRole('button', { name: /Add Nimbus Book 1 .* to your Wish List/ });
    expect(visible()).not.toMatch(catalogueBannedWords(true));
  });

  it('a card carries a small heart beside its link, for a viewer too', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?category=IT&group=laptops': [
        catList([1, 2, 3, 4, 5, 6].map((n) => card(n))),
      ],
      'GET /wishlist': [list([item(2)])],
      'POST /wishlist': [list([item(1), item(2)])],
    });
    const user = await open('#products?category=IT&group=laptops', as('viewer', false));
    const heart = await screen.findByRole('button', {
      name: /Add Nimbus Book 1 .* to your Wish List/,
    });
    expect(heart.closest('a')).toBeNull();
    expect(
      await screen.findByRole('button', { name: /Remove Nimbus Book 2 .* from your Wish List/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await user.click(heart);
    expect(bodies('POST', '/wishlist')).toEqual([{ productId: PID(1) }]);
    expect(window.location.hash).toBe('#products?category=IT&group=laptops');
  });
});

describe('#cart Saved for later (Ruling 400)', () => {
  it('Save for later moves a line under the cart with its units; Move to cart and Delete', async () => {
    f.api({
      'GET /cart': [cartOf([line(1), line(2, { units: 3 })])],
      [`POST /cart/lines/${LINE(2)}/save`]: [cartOf([line(1)], [line(2, { units: 3 })])],
      [`POST /cart/saved/${LINE(2)}/move`]: [cartOf([line(1), line(2, { units: 3 })])],
      [`DELETE /cart/saved/${LINE(3)}`]: [cartOf([line(1)])],
    });
    const user = await open('#cart');
    await user.click(
      await screen.findByRole('button', { name: /Save Nimbus Book 2 .* for later/ }),
    );
    const saved = within(await screen.findByRole('list', { name: 'Saved for later' }));
    expect(
      screen.getByRole('heading', { name: 'Saved for later (1 product)' }),
    ).toBeInTheDocument();
    expect(saved.getByText('3 units')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Products in your cart' })).queryByText(
        /Nimbus Book 2/,
      ),
    ).toBeNull();
    await user.click(saved.getByRole('button', { name: /Move Nimbus Book 2 .* to cart/ }));
    expect(
      await screen.findByRole('button', { name: /Save Nimbus Book 2 .* for later/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Saved for later' })).toBeNull();
    expect(f.sent('POST', `/cart/lines/${LINE(2)}/save`)).toHaveLength(1);
    expect(f.sent('POST', `/cart/saved/${LINE(2)}/move`)).toHaveLength(1);
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('a saved product no longer offered cannot move; Delete removes it', async () => {
    f.api({
      'GET /cart': [
        cartOf(
          [line(1)],
          [line(3, { problem: 'not_listed', unitPriceInclGst: null, lineTotalInclGst: null })],
        ),
      ],
      [`DELETE /cart/saved/${LINE(3)}`]: [cartOf([line(1)])],
    });
    const user = await open('#cart');
    const saved = within(await screen.findByRole('list', { name: 'Saved for later' }));
    expect(saved.getByText('No longer offered by GroNext.')).toBeInTheDocument();
    expect(saved.getByRole('button', { name: /Move Nimbus Book 3 .* to cart/ })).toBeDisabled();
    await user.click(saved.getByRole('button', { name: /Delete Nimbus Book 3/ }));
    await vi.waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Saved for later' })).toBeNull(),
    );
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });
});
