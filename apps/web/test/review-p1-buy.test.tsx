// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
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

// Review P1, the buying path (points 9, 11, 18, 20, 25, 38-43, 45, 47-49, 53, 54). Synthetic
// firms, products and figures only.

const AS_OF = '2026-11-22T05:45:00.000Z';
const LINE = (n: number) => `6f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const ON = { deliveries: false, messages: false, ordering: true };
const as = (role: Role, ordering = true): Me =>
  me({ role, firms: [{ ...FIRM_A, role }], features: { ...ON, ordering } });

async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const main = () => within(screen.getByRole('main'));

/** The JSON bodies sent to one route. */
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

const cartOf = (lines: ReturnType<typeof line>[], over: Record<string, unknown> = {}) =>
  ok({
    data: {
      lines,
      units: lines.reduce((s, l) => s + l.units, 0),
      totalInclGst: '109980.00',
      ready: lines.length > 0 && lines.every((l) => l.problem === null),
      saved: [],
      ...over,
    },
    asOf: AS_OF,
  });

const EMPTY_CART = cartOf([], { totalInclGst: '0.00' });

describe('review P1 9: a card becomes the − n + stepper once its product is in the cart', () => {
  it('Add to cart adds one; then the stepper sets the line, typed numbers too; 0 removes it', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET ${LAPTOPS}`]: [catList([card(1), card(2)])],
      'POST /cart/lines': [cartOf([line(1, { units: 1 })])],
      [`PATCH /cart/lines/${LINE(1)}`]: [
        cartOf([line(1, { units: 2 })]),
        cartOf([line(1, { units: 7 })]),
      ],
      [`DELETE /cart/lines/${LINE(1)}`]: [EMPTY_CART],
    });
    const user = await open('#products?category=IT&group=laptops');
    await user.click(await screen.findByRole('button', { name: /Add Nimbus Book 1 i5.* to cart/ }));
    const group = await screen.findByRole('group', {
      name: /Units of Nimbus Book 1 .* in your cart/,
    });
    const units = within(group).getByRole('textbox', { name: 'Units' });
    expect(units).toHaveValue('1');
    // the other card is untouched
    expect(
      screen.getByRole('button', { name: /Add Nimbus Book 2 i5.* to cart/ }),
    ).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: 'One more' }));
    await waitFor(() => expect(units).toHaveValue('2'));
    await user.clear(units);
    await user.type(units, '7{Enter}');
    await waitFor(() => expect(units).toHaveValue('7'));
    expect(bodies('PATCH', `/cart/lines/${LINE(1)}`)).toEqual([{ units: 2 }, { units: 7 }]);
    await user.clear(units);
    await user.type(units, '0{Enter}');
    expect(
      await screen.findByRole('button', { name: /Add Nimbus Book 1 i5.* to cart/ }),
    ).toBeInTheDocument();
    expect(bodies('DELETE', `/cart/lines/${LINE(1)}`)).toHaveLength(1);
  });

  it('the stepper keeps the cart rule: never above 50 units (Ruling 243)', async () => {
    f.api({
      'GET /cart': [cartOf([line(1, { units: 50 })])],
      'GET /catalogue/home': [catHome()],
      [`GET ${LAPTOPS}`]: [catList([card(1)])],
    });
    await open('#products?category=IT&group=laptops');
    const group = await screen.findByRole('group', {
      name: /Units of Nimbus Book 1 .* in your cart/,
    });
    expect(within(group).getByRole('button', { name: 'One more' })).toBeDisabled();
    expect(within(group).getByRole('button', { name: 'One less' })).toBeEnabled();
  });
});

const SHIP = '4e000000-0000-4000-8000-000000000002';
const shipTo = ok({
  data: {
    items: [{ id: SHIP, name: 'Godown', lines: ['Plot 4', 'Ahmedabad 380015'], isDefault: true }],
  },
  asOf: AS_OF,
});
const reviewOf = (lines: ReturnType<typeof line>[], total: string) =>
  ok({
    data: {
      lines,
      units: lines.reduce((s, l) => s + l.units, 0),
      totalInclGst: total,
      shipTo: { id: SHIP, name: 'Godown', lines: ['Plot 4'], isDefault: true },
      remarks: null,
      partnerRef: null,
      payloadHash: 'a'.repeat(64),
    },
    asOf: AS_OF,
  });
const rates = (items: { productId: string; gstPct: number }[]) =>
  ok({ data: { items }, asOf: AS_OF });
const two = [
  line(1, { units: 1, unitPriceInclGst: '64000.00', lineTotalInclGst: '64000.00' }),
  line(2, { units: 1, unitPriceInclGst: '11800.00', lineTotalInclGst: '11800.00' }),
];
const BOTH = `/catalogue/gst-rates?ids=${PID(1)},${PID(2)}`;

describe('review P1 39: the price with its taxable value and GST', () => {
  it('the product page: "₹54,237.29 + 18% GST" under the price; no rate, only "incl. GST"', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ price: { amountInclGst: '64000.00', from: null }, gstPct: 18 }),
      ],
      [`GET /catalogue/products/${PID(2)}`]: [
        catProduct({
          id: PID(2),
          name: 'Never billed',
          price: { amountInclGst: '64000.00', from: null },
          gstPct: null,
        }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const price = await screen.findByRole('region', { name: 'Price' });
    expect(within(price).getByText('₹54,237.29 + 18% GST')).toBeInTheDocument();
    expect(within(price).getByText('incl. GST')).toBeInTheDocument();
    window.location.hash = `#product/${PID(2)}`;
    await screen.findByRole('heading', { level: 1, name: 'Never billed' });
    const plain = screen.getByRole('region', { name: 'Price' });
    expect(plain.textContent).not.toMatch(/% GST/);
    expect(within(plain).getByText('incl. GST')).toBeInTheDocument();
  });

  it('cart: one "Total (N units)" card with the taxable value and GST as two rows (point 45)', async () => {
    f.api({
      'GET /cart': [cartOf(two, { totalInclGst: '75800.00' })],
      [`GET ${BOTH}`]: [
        rates([
          { productId: PID(1), gstPct: 18 },
          { productId: PID(2), gstPct: 18 },
        ]),
      ],
    });
    await open('#cart');
    const total = await screen.findByRole('complementary', { name: 'Cart total' });
    expect(screen.getAllByRole('complementary', { name: 'Cart total' })).toHaveLength(1);
    expect(total.textContent).toMatch(/^Total \(2 units\): ₹75,800 incl\. GST/);
    expect(screen.queryByText(/Subtotal/)).toBeNull();
    await waitFor(() => expect(total.textContent).toContain('Taxable value₹64,237.29'));
    expect(total.textContent).toContain('GST (18%)₹11,562.71');
    // one Proceed to order only
    expect(main().getAllByRole('link', { name: 'Proceed to order' })).toHaveLength(1);
  });

  it('cart: a line with no known rate keeps the total as one "incl. GST" figure', async () => {
    f.api({
      'GET /cart': [cartOf(two, { totalInclGst: '75800.00' })],
      [`GET ${BOTH}`]: [rates([{ productId: PID(1), gstPct: 18 }])],
    });
    await open('#cart');
    const total = await screen.findByRole('complementary', { name: 'Cart total' });
    await waitFor(() => expect(f.sent('GET', BOTH)).toHaveLength(1));
    expect(total.textContent).not.toMatch(/Taxable value|GST \(/);
  });
});

describe('review P1 47, 48 and the button rule: checkout', () => {
  it('no "Plain text."; the next step is said above the one orange Send order request', async () => {
    f.api({
      'GET /cart': [cartOf(two, { totalInclGst: '75800.00' })],
      'GET /orders/ship-to': [shipTo],
      'POST /orders/review': [reviewOf(two, '75800.00')],
      [`GET ${BOTH}`]: [
        rates([
          { productId: PID(1), gstPct: 18 },
          { productId: PID(2), gstPct: 12 },
        ]),
      ],
    });
    const user = await open('#checkout');
    await screen.findByRole('radio', { name: /Godown/ });
    expect(document.body.textContent).not.toContain('Plain text');
    expect(screen.getByText('0 / 300')).toBeInTheDocument();
    const go = screen.getByRole('button', { name: 'Continue' });
    expect(go).toHaveClass('primary');
    expect(go).not.toHaveClass('buy');
    await user.click(go);
    const send = await screen.findByRole('button', { name: 'Send order request' });
    expect(send).toHaveClass('primary', 'buy');
    const next = screen.getByText(
      'Your salesperson confirms the order. You will see each step in Orders.',
    );
    expect(next.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // two rates: the GST row has no single rate
    const side = screen.getByRole('complementary', { name: 'Order summary' });
    await waitFor(() => expect(side.textContent).toContain('Taxable value₹64,773.00'));
    expect(side.textContent).toContain('GST₹11,027.00');
  });
});

describe('review P1 25: Bought before says when and how many', () => {
  it('newest purchase first, with the line from the invoices; no units when unknown', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [
        catHome({
          boughtBefore: [
            card(1, { lastBought: { on: '2026-10-01', units: null } }),
            card(2, { lastBought: { on: '2026-11-12', units: 5 } }),
          ],
        }),
      ],
    });
    await open('#bought');
    const list = await screen.findByRole('list', { name: 'Bought before' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Last bought 12-11-2026 · 5 units');
    expect(items[0]).toHaveTextContent('Nimbus Book 2');
    expect(items[1]).toHaveTextContent(/Last bought 01-10-2026(?! ·)/);
    // the card's add is there (it becomes the stepper once in the cart, point 9)
    expect(
      within(items[0]!).getByRole('button', { name: /Add Nimbus Book 2 .* to cart/ }),
    ).toBeInTheDocument();
  });
});

describe('review P1 11: small grey text that survives sunlight', () => {
  const css = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
  /** Every block of one selector (first-level rules and media rules alike). */
  const rules = (text: string, sel: string) =>
    [
      ...text.matchAll(
        new RegExp(`(^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'g'),
      ),
    ].map((m) => m[2] ?? '');
  it('the card spec line is 13 px in #3D4141 on every width', () => {
    const blocks = rules(css('catalogue/catalogue.css'), '.pc-spec');
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) if (/font-size/.test(b)) expect(b).toMatch(/font-size:\s*13px/);
    expect(blocks.join('')).toMatch(/color:\s*var\(--color-text-2\)/);
    expect(css('styles/tokens.css')).toMatch(/--color-text-2:\s*#3d4141/);
  });
  it('chips are 12 px at least: card badges, the customer offer chip, document chips', () => {
    for (const [file, sel] of [
      ['catalogue/badges.css', '.bdg'],
      ['catalogue/badges.css', '.bdg-card .bdg-k-offer'],
      ['account/app.css', '.tchip'],
    ] as const)
      for (const b of rules(css(file), sel))
        for (const m of b.matchAll(/font-size:\s*(\d+)px/g))
          expect(Number(m[1]), sel).toBeGreaterThanOrEqual(12);
  });
});

describe('review P1 40: the product title', () => {
  it('shows brand, family and model; the whole name stays for screen readers and in the table', async () => {
    const name = 'Laptop Nimbus NB-15X (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ name, brand: 'Nimbus', model: 'NB-15X' }),
      ],
    });
    await open(`#product/${PID(1)}`);
    const h = await screen.findByRole('heading', { level: 1, name });
    expect(h).toHaveTextContent(/^Nimbus Laptop NB-15X$/);
    const table = screen.getByRole('table', { name: 'Specifications' });
    expect(within(table).getByRole('rowheader', { name: 'Full name' })).toBeInTheDocument();
    expect(within(table).getByText(name)).toBeInTheDocument();
  });
});

describe('review P1 18: products while a search is typed', () => {
  const box = () => screen.getByRole('searchbox', { name: 'Search products' });
  const SUGGEST = 'GET /catalogue/products?q=nim&suggest=1';
  const found = () =>
    catList(
      [1, 2, 3, 4, 5, 6].map((n) => card(n)),
      {
        total: 6,
        facets: {
          brands: [{ slug: 'nimbus', name: 'Nimbus', count: 6 }],
          categories: [],
          groups: [{ slug: 'laptops', name: 'Laptops (18%)', count: 6 }],
        },
        store: { slug: 'nimbus', name: 'Nimbus', exact: false },
      },
    );

  it('five products (photo, model, price) and one category line; a tap opens the product', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [SUGGEST]: [found()],
      [`GET /catalogue/products/${PID(2)}`]: [
        catProduct({ id: PID(2), name: 'Nimbus Book 2 i5 16GB 512GB' }),
      ],
    });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'nim');
    const products = await screen.findByRole('list', { name: 'Products' });
    const rows = within(products).getAllByRole('button');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('NB-1');
    expect(rows[0]).toHaveTextContent('₹54,990');
    expect(rows[0]!.querySelector('img')).not.toBeNull();
    const cat = screen.getByRole('list', { name: 'Category' });
    expect(within(cat).getByRole('button', { name: 'Laptops in Nimbus' })).toBeInTheDocument();
    // the typed words are read once and never as a search (suggest=1)
    expect(f.sent('GET', '/catalogue/products?q=nim&suggest=1')).toHaveLength(1);
    expect(f.sent('GET', '/catalogue/products?q=nim')).toHaveLength(0);
    await user.click(within(products).getByRole('button', { name: 'Nimbus Book 2 i5 16GB 512GB' }));
    await waitFor(() => expect(window.location.hash).toBe(`#product/${PID(2)}`));
  });

  it('the category line opens its list; Enter keeps the full results', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [SUGGEST]: [found(), found()],
      'GET /catalogue/products?group=laptops&brand=nimbus': [catList([card(1)])],
      'GET /catalogue/products?q=nim': [catList([card(1)])],
    });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'nim');
    await user.click(await screen.findByRole('button', { name: 'Laptops in Nimbus' }));
    await waitFor(() => expect(window.location.hash).toBe('#products?group=laptops&brand=nimbus'));
    await user.click(box());
    await user.type(box(), 'nim{Enter}');
    await waitFor(() => expect(window.location.hash).toBe('#products?q=nim'));
  });
});
