// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_ORDER_WORDS, productsPath, type Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { SchemeProgress } from '../src/catalogue/SchemeProgress';
import {
  FIRM_A,
  PH,
  PID,
  card,
  catHome,
  catList,
  catProduct,
  catSimilar,
  fakeApi,
  me,
  offerCard,
  OID,
  ok,
} from './helpers/fake-api';

// Owner 27-11-2026: the cart as Amazon's Shopping Cart, and Amazon's "Added to cart" sheet (or
// toast). Synthetic data only.

const AS_OF = '2026-11-27T05:45:00.000Z';
const LINE = (n: number) => `6f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = (n: number) => `/catalogue/products/${PID(n)}`;

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const owner = (): Me =>
  me({
    role: 'owner',
    firms: [{ ...FIRM_A, role: 'owner' }],
    features: { deliveries: false, messages: false, ordering: true },
  });

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(owner())] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const line = (n: number, over: Record<string, unknown> = {}) => ({
  id: LINE(n),
  product: {
    id: PID(n),
    name: `Nimbus Book ${n} i5 16GB 512GB`,
    brand: 'Nimbus',
    model: `NB-${n}`,
    category: 'IT',
    photo: { id: PH(n) },
  },
  units: 1,
  unitPriceInclGst: '53245.00',
  lineTotalInclGst: '53245.00',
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
      totalInclGst: '106490.00',
      ready: lines.every((l) => l.problem === null),
      saved,
    },
    asOf: AS_OF,
  });
const main = () => within(screen.getByRole('main'));

describe("#cart as Amazon's Shopping Cart (owner 27-11)", () => {
  it('the header, Price, the subtotal under the lines and the total card on one line', async () => {
    f.api({ 'GET /cart': [cartOf([line(1), line(2)])] });
    await open('#cart');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Shopping Cart' }),
    ).toBeInTheDocument();
    expect(main().getByText('Price')).toBeInTheDocument();
    const total = screen.getByRole('complementary', { name: 'Cart total' });
    expect(total.textContent).toMatch(/^Subtotal \(2 items\): ₹1,06,490\.00incl\. GST/);
    expect(document.querySelector('.ct-subtotal')?.textContent).toBe(
      'Subtotal (2 items): ₹1,06,490.00',
    );
    // no selection is supported: no "Deselect all items"
    expect(screen.queryByText(/Deselect all/)).toBeNull();
    expect(main().getAllByRole('button', { name: /^Delete Nimbus Book/ })).toHaveLength(2);
    expect(main().getAllByRole('button', { name: /^Share Nimbus Book/ })).toHaveLength(2);
  });

  it('a line: brand and model, a live brand offer, See more like this; a bin at 1 deletes', async () => {
    f.api({
      'GET /cart': [cartOf([line(1)])],
      [`GET ${P(1)}`]: [
        catProduct({
          offers: [offerCard(9, { headline: 'Cashback on Nimbus Book' })],
        }),
      ],
      [`DELETE /cart/lines/${LINE(1)}`]: [cartOf([])],
    });
    const user = await open('#cart');
    const lines = within(await screen.findByRole('list', { name: 'Products in your cart' }));
    expect(lines.getByText('Nimbus · NB-1')).toBeInTheDocument();
    expect(await lines.findByRole('link', { name: 'Cashback on Nimbus Book' })).toHaveAttribute(
      'href',
      `#offer/${OID(9)}`,
    );
    expect(lines.getByRole('link', { name: /See more like Nimbus Book 1/ })).toHaveAttribute(
      'href',
      '#products?group=laptops',
    );
    await user.click(lines.getByRole('button', { name: /Remove Nimbus Book 1 .* from cart/ }));
    expect(await screen.findByText('Your myGroNext Cart is empty')).toBeInTheDocument();
    expect(f.sent('DELETE', `/cart/lines/${LINE(1)}`)).toHaveLength(1);
  });

  it('Customers who bought these also bought, carousels, and nothing banned', async () => {
    f.api({
      'GET /cart': [cartOf([line(1)])],
      [`GET ${P(1)}`]: [catProduct({ boughtTogether: [card(5, { name: 'Orbit Mouse M1' })] })],
      [`GET ${P(1)}/similar`]: [catSimilar([card(6, { name: 'Nimbus Book 6 i7' })])],
      'GET /catalogue/home': [catHome({ newLaunches: [card(7, { name: 'Nimbus Air 7' })] })],
    });
    await open('#cart');
    const also = await screen.findByRole('region', {
      name: 'Customers who bought these also bought',
    });
    expect(within(also).getByRole('link', { name: 'Orbit Mouse M1' })).toHaveAttribute(
      'href',
      `#product/${PID(5)}`,
    );
    expect(within(also).getByText('incl. GST')).toBeInTheDocument();
    expect(
      await screen.findByRole('region', { name: 'Products related to items in your cart' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'New launches' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(BANNED_ORDER_WORDS);
    expect(document.body.textContent).not.toMatch(/MRP|% off|in stock|credit limit|NLC/i);
  });

  it('Saved for later as cards with Move to cart; the empty cart keeps the carousels', async () => {
    f.api({
      'GET /cart': [cartOf([], [line(2, { units: 3 })])],
      'GET /catalogue/home': [catHome({ boughtBefore: [card(3, { name: 'Nimbus Book 3' })] })],
    });
    await open('#cart');
    expect(
      await screen.findByRole('heading', { name: 'Your myGroNext Cart is empty' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Shop' })).toHaveAttribute('href', '#shop');
    expect(screen.getByRole('heading', { name: 'Saved for later (1 item)' })).toBeInTheDocument();
    const saved = within(screen.getByRole('list', { name: 'Saved for later' }));
    expect(saved.getByRole('button', { name: /Move Nimbus Book 2 .* to cart/ })).toBeEnabled();
    expect(await screen.findByRole('region', { name: 'Buy it again' })).toBeInTheDocument();
  });
});

describe('Added to cart (owner 27-11)', () => {
  const mouse = { slug: 'mouse', name: 'Mouse', count: 3 };
  const bag = { slug: 'laptop-bag', name: 'Laptop Bag', count: 2 };
  const groupsList = catList([], {
    facets: {
      brands: [],
      groups: [{ slug: 'laptops', name: 'Laptops', count: 40 }, mouse, bag],
    },
  });

  it('a product with accessories: the sheet, grouped "Mouse (3)", + Add, and it closes', async () => {
    f.api({
      'GET /cart': [cartOf([])],
      [`GET ${P(1)}`]: [catProduct()],
      [`GET ${P(1)}/similar`]: [catSimilar([])],
      [`GET ${productsPath({})}`]: [groupsList],
      [`GET ${productsPath({ group: 'mouse', sort: 'bestseller' })}`]: [
        catList([
          card(11, { name: 'Orbit Mouse M1' }),
          card(12, { name: 'Orbit Mouse M2' }),
          card(13),
        ]),
      ],
      [`GET ${productsPath({ group: 'laptop-bag', sort: 'bestseller' })}`]: [
        catList([card(14, { name: 'Nimbus Sleeve 15' })]),
      ],
      'POST /cart/lines': [cartOf([line(1)]), cartOf([line(1), line(11)])],
    });
    const user = await open(`#product/${PID(1)}`);
    await user.click(await screen.findByRole('button', { name: 'Add to cart' }, { timeout: 3000 }));
    const sheet = await screen.findByRole('dialog', { name: 'Added to cart' }, { timeout: 4000 });
    const s = within(sheet);
    expect(sheet.textContent).toMatch(/Cart subtotal \(1 item\): ₹1,06,490\.00/);
    expect(s.getByRole('heading', { name: 'Recommended products with this laptop' })).toBeVisible();
    expect(s.getByRole('heading', { name: 'Mouse (3)' })).toBeInTheDocument();
    expect(s.getByRole('heading', { name: 'Laptop Bag (2)' })).toBeInTheDocument();
    // at most 2 rows a group
    expect(within(s.getByRole('region', { name: 'Mouse' })).getAllByRole('listitem')).toHaveLength(
      2,
    );
    expect(s.getByRole('link', { name: 'Cart' })).toHaveAttribute('href', '#cart');
    expect(s.getByRole('link', { name: 'Proceed to order' })).toHaveAttribute('href', '#checkout');
    await user.click(s.getByRole('button', { name: 'Add Orbit Mouse M1 to cart' }));
    expect(await s.findByRole('button', { name: 'Orbit Mouse M1 added' })).toBeInTheDocument();
    expect(f.sent('POST', '/cart/lines')).toHaveLength(2);
    expect(sheet.textContent).not.toMatch(/MRP|% off|protect|in stock/i);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('nothing to suggest: only the small toast, which goes by itself', async () => {
    f.api({
      'GET /cart': [cartOf([])],
      [`GET ${P(1)}`]: [catProduct({ group: { slug: 'coolers', name: 'Coolers' } })],
      [`GET ${P(1)}/similar`]: [catSimilar([])],
      'POST /cart/lines': [cartOf([line(1)])],
    });
    const user = await open(`#product/${PID(1)}`);
    await user.click(await screen.findByRole('button', { name: 'Add to cart' }, { timeout: 3000 }));
    const toast = await screen.findByText(
      (_, el) => el?.classList.contains('ad-toast') ?? false,
      undefined,
      { timeout: 4000 },
    );
    expect(toast.textContent).toBe(' Added to cart');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.querySelector('.ad-toast')).toBeNull(), {
      timeout: 4000,
    });
  });
});

describe('SchemeProgress (owner 27-11: the slot for GroNext schemes)', () => {
  it('renders nothing without real data', () => {
    const { container } = render(<SchemeProgress scheme={null} />);
    expect(container.innerHTML).toBe('');
  });
  it('the title, the bar, the sub-line and a link', () => {
    render(
      <SchemeProgress
        scheme={{ title: 'Buy 4 more for 1 free', progress: 0.6, sub: '6 of 10', href: '#x' }}
      />,
    );
    const bar = screen.getByRole('progressbar', { name: 'Buy 4 more for 1 free' });
    expect(bar).toHaveAttribute('aria-valuenow', '60');
    expect(screen.getByRole('link')).toHaveAttribute('href', '#x');
    expect(screen.getByText('6 of 10')).toBeInTheDocument();
  });
});
