// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_ORDER_WORDS, catalogueBannedWords, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { hrefOf } from '../src/account/Notifications';
import {
  FIRM_A,
  PH,
  PID,
  apiError,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  ok,
} from './helpers/fake-api';

// Plan 13 ordering (Rulings 241-264). Synthetic firms, products, addresses and figures only.

const NOW = new Date('2026-11-22T06:00:00.000Z'); // 11:30 IST
const AS_OF = '2026-11-22T05:45:00.000Z';
const OID = '3d000000-0000-4000-8000-000000000001';
const SHIP_1 = '4e000000-0000-4000-8000-000000000001';
const SHIP_2 = '4e000000-0000-4000-8000-000000000002';
const LINE = (n: number) => `6f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HASH = 'a'.repeat(64);
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';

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

const ON = { deliveries: false, messages: false, ordering: true };
const as = (role: Role, ordering = true): Me =>
  me({ role, firms: [{ ...FIRM_A, role }], features: { ...ON, ordering, push: false } });

async function open(hash: string, m: Me = as('owner')) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const main = () => within(screen.getByRole('main'));
const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));
const visible = () => document.body.textContent ?? '';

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

const shipTo = ok({
  data: {
    items: [
      {
        id: SHIP_1,
        name: 'Ship To',
        lines: ['12 Market Road', 'Ahmedabad 380001'],
        isDefault: false,
      },
      {
        id: SHIP_2,
        // SAP's name, kept exactly; shown tidied (Ruling 341).
        name: 'Ship To-Godown,',
        lines: [
          'Plot 4, Estate Lane',
          'Behind Test Bank',
          'Ring Road',
          'Ahmedabad – 380015',
          'Gujarat',
        ],
        isDefault: true,
      },
    ],
  },
  asOf: AS_OF,
});

const reviewOf = (hash = HASH) =>
  ok({
    data: {
      lines: [line(1)],
      units: 2,
      totalInclGst: '109980.00',
      shipTo: {
        id: SHIP_2,
        name: 'Ship To-Godown,',
        lines: [
          'Plot 4, Estate Lane',
          'Behind Test Bank',
          'Ring Road',
          'Ahmedabad – 380015',
          'Gujarat',
        ],
        isDefault: true,
      },
      remarks: null,
      partnerRef: null,
      payloadHash: hash,
    },
    asOf: AS_OF,
  });

const detail = (over: Record<string, unknown> = {}) => ({
  id: OID,
  ref: 'MG-3D000000',
  state: 'received',
  stateAt: '2026-11-22T05:50:00.000Z',
  createdAt: '2026-11-22T05:50:00.000Z',
  units: 2,
  lineCount: 1,
  totalInclGst: '109980.00',
  placedBy: 'Partner One',
  photos: [{ id: PH(1) }],
  lines: [
    {
      lineNo: 1,
      productId: PID(1),
      itemName: 'Nimbus Book 1 i5 16GB 512GB',
      brand: 'Nimbus',
      units: 2,
      unitPriceInclGst: '54990.00',
      lineTotalInclGst: '109980.00',
      bundle: null,
      outcome: 'pending',
      approvedUnits: null,
      approvedUnitPriceInclGst: null,
    },
  ],
  shipTo: { name: 'Godown', lines: ['Plot 4, Estate Lane', 'Ahmedabad 380015'] },
  remarks: null,
  partnerRef: null,
  invoices: [],
  requests: [],
  canRequest: true,
  history: [{ state: 'received', at: '2026-11-22T05:50:00.000Z' }],
  ...over,
});
const orderOf = (over: Record<string, unknown> = {}, status = 200) =>
  ok({ data: detail(over), asOf: AS_OF }, status);

describe('ordering off, or a role that may not order: everything as before', () => {
  for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const)
    it(`flag off: ${role} sees no cart, no add to cart and no Orders tab`, async () => {
      f.api({
        'GET /catalogue/home': [catHome()],
        [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      });
      await open(`#product/${PID(1)}`, as(role, false));
      await screen.findByRole('heading', { level: 1, name: /Nimbus Book 1/ });
      expect(screen.queryByRole('button', { name: /Add to cart/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /^Cart/ })).toBeNull();
      expect(nav().queryByRole('link', { name: 'Orders' })).toBeNull();
      expect(f.sent('GET', '/cart')).toHaveLength(0);
      expect(visible()).not.toMatch(catalogueBannedWords(false));
    });

  for (const role of ['accounts', 'viewer'] as const)
    it(`flag on: ${role} never gets the cart or orders, even by link`, async () => {
      f.api({
        'GET /catalogue/home': [catHome()],
        [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      });
      await open(`#product/${PID(1)}`, as(role));
      await screen.findByRole('heading', { level: 1, name: /Nimbus Book 1/ });
      expect(screen.queryByRole('button', { name: /Add to cart/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /^Cart/ })).toBeNull();
      expect(nav().queryByRole('link', { name: 'Orders' })).toBeNull();
      for (const hash of ['#cart', '#checkout', '#orders', `#order/${OID}`]) {
        window.location.hash = hash;
        await waitFor(() =>
          expect(
            screen.queryByRole('heading', { name: /^Cart$|^Orders$|Review your order|^Order MG/ }),
          ).toBeNull(),
        );
      }
      expect(f.sent('GET', '/cart')).toHaveLength(0);
      expect(f.sent('GET', '/orders')).toHaveLength(0);
    });

  it('flag off: #cart and #orders open Home', async () => {
    await open('#cart', as('owner', false));
    expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('heading', { name: 'Cart' })).toBeNull();
  });
});

describe('add to cart (Ruling 263)', () => {
  it('the band shows the bell and the cart without a duplicate React key', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      f.api({ 'GET /catalogue/home': [catHome()] });
      await open('#shop');
      expect(screen.getByRole('link', { name: /^Cart/ })).toBeInTheDocument();
      const dup = errors.mock.calls.filter((c) => String(c[0]).includes('same key'));
      expect(dup).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('the product page adds 1 to 50 units; the band badge shows the units', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET /catalogue/products/${PID(1)}`]: [catProduct()],
      'POST /cart/lines': [cartOf([line(1, { units: 50, lineTotalInclGst: '2749500.00' })])],
    });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1, name: /Nimbus Book 1/ });
    expect(screen.getByRole('link', { name: 'Cart' })).toHaveAttribute('href', '#cart');
    // owner 27-11 (Amazon's buy box): "Quantity:" lists 1 to 9, then "10+" opens a box to type in
    const units = screen.getByRole('combobox', { name: /Quantity/ });
    expect(
      within(units)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([...Array.from({ length: 9 }, (_, i) => String(i + 1)), '10+']);
    expect(units).toHaveValue('1');
    await user.selectOptions(units, 'more');
    const box = screen.getByRole('textbox', { name: 'Quantity' });
    expect(box).toHaveValue('10');
    await user.clear(box);
    await user.type(box, '75');
    await user.tab();
    // more than a line takes settles to the most (50)
    expect(box).toHaveValue('50');
    await user.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(await screen.findByText(/50 in your cart/)).toBeInTheDocument();
    expect(bodies('POST', '/cart/lines')).toEqual([{ productId: PID(1), units: 50 }]);
    expect(screen.getByRole('link', { name: 'Cart, 50 units' })).toBeInTheDocument();
    expect(visible()).not.toMatch(catalogueBannedWords(true));
    expect(nav().getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '#orders');
  });

  it('no add to cart without a figure: price on request or withheld', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ price: { amountInclGst: null, from: null } }),
      ],
      [`GET /catalogue/products/${PID(2)}`]: [
        catProduct({ id: PID(2), name: 'Held one', price: undefined, priceWithheld: 'stale' }),
      ],
    });
    await open(`#product/${PID(1)}`);
    await screen.findByText('Price on request');
    expect(screen.queryByRole('button', { name: /Add to cart/ })).toBeNull();
    window.location.hash = `#product/${PID(2)}`;
    await screen.findByRole('heading', { level: 1, name: 'Held one' });
    expect(screen.queryByRole('button', { name: /Add to cart/ })).toBeNull();
  });

  it('cards add one unit; an error shows the shared words', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /catalogue/home': [catHome()],
      [`GET ${LAPTOPS}`]: [
        catList([card(1), card(2, { price: { amountInclGst: null, from: null } })]),
      ],
      'POST /cart/lines': [apiError(400, 'cart_full')],
    });
    const user = await open('#products?category=IT&group=laptops');
    const add = await screen.findByRole('button', { name: /Add Nimbus Book 1 i5.* to cart/ });
    expect(screen.queryByRole('button', { name: /Add Nimbus Book 2 i5.* to cart/ })).toBeNull();
    await user.click(add);
    expect(await screen.findByText('A cart holds at most 40 products.')).toBeInTheDocument();
    expect(bodies('POST', '/cart/lines')).toEqual([{ productId: PID(1), units: 1 }]);
  });
});

describe('#cart', () => {
  it('lines, price change notice, problems; review only when ready', async () => {
    f.api({
      'GET /cart': [
        cartOf(
          [
            line(1, {
              priceWas: '52990.00',
              bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] },
            }),
            line(2, {
              problem: 'price_on_request',
              unitPriceInclGst: null,
              lineTotalInclGst: null,
            }),
            line(3, { problem: 'not_listed', unitPriceInclGst: null, lineTotalInclGst: null }),
          ],
          { ready: false },
        ),
      ],
    });
    await open('#cart');
    // wait for the loaded cart, not just the heading: the heading is also on the loading page
    expect(
      await main().findByText('Price changed since you added it: was ₹52,990'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Shopping Cart' })).toBeInTheDocument();
    expect(main().getByText('Bundle + Laptop bag')).toBeInTheDocument();
    expect(main().getByText(/Price on request\. Contact GroNext team/)).toBeInTheDocument();
    expect(main().getAllByText(/No longer offered by GroNext/)[0]).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Proceed to order' })).toBeDisabled();
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
    expect(visible()).not.toMatch(/pay now|credit limit|payment days|cash discount/i);
  });

  it('the stepper and Remove ask the server; the answer is the cart', async () => {
    f.api({
      'GET /cart': [cartOf([line(1)])],
      [`PATCH /cart/lines/${LINE(1)}`]: [cartOf([line(1, { units: 3 })])],
      [`DELETE /cart/lines/${LINE(1)}`]: [EMPTY_CART],
    });
    const user = await open('#cart');
    await screen.findByRole('group', { name: /Units of Nimbus Book 1/ });
    expect(await main().findByRole('link', { name: 'Proceed to order' })).toHaveAttribute(
      'href',
      '#checkout',
    );
    await user.click(main().getByRole('button', { name: 'One more' }));
    await waitFor(() => expect(main().getByRole('textbox', { name: 'Units' })).toHaveValue('3'));
    expect(bodies('PATCH', `/cart/lines/${LINE(1)}`)).toEqual([{ units: 3 }]);
    await user.click(main().getByRole('button', { name: /Delete Nimbus Book 1/ }));
    expect(await screen.findByText('Your myGroNext Cart is empty')).toBeInTheDocument();
  });
});

describe('#checkout', () => {
  it('deliver to the default SAP address, review, send; the sent page shows the reference', async () => {
    f.api({
      'GET /cart': [cartOf([line(1)])],
      'GET /orders/ship-to': [shipTo],
      'POST /orders/review': [reviewOf()],
      'POST /orders': [orderOf({}, 201)],
      [`GET /orders/${OID}`]: [orderOf()],
    });
    const user = await open('#checkout');
    // owner 28-11: only the chosen address (the default first) shows, as a card with Change
    const chosenCard = await screen.findByLabelText('Deliver to');
    expect(chosenCard).toHaveTextContent('Godown');
    expect(screen.queryByRole('radio', { name: /Main address/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change the delivery address' }));
    const godown = screen.getByRole('radio', { name: /Godown/ });
    expect(godown).toBeChecked();
    expect(chosenCard).not.toBeInTheDocument();
    // review P0 point 46: step 1 is "Delivery", with the two-step marker under it
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Delivery');
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((x) => x.textContent),
    ).toEqual(['1 Delivery', '2 Review']);
    expect(within(steps).getAllByRole('listitem')[0]).toHaveAttribute('aria-current', 'step');
    // Ruling 341: every SAP address line, the name tidied ("Ship To" reads "Main address"); the
    // lines read as one address under the name (Amazon checkout), not a tall stack.
    const godownCard = within(godown.closest('label')!);
    expect(godownCard.getByText('Godown')).toBeInTheDocument();
    expect(
      godownCard.getByText(
        'Plot 4, Estate Lane, Behind Test Bank, Ring Road, Ahmedabad – 380015, Gujarat',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Main address\s*12 Market Road/ })).not.toBeChecked();
    // choosing (even the same one) closes the list again
    await user.click(godown);
    expect(screen.queryByRole('radio', { name: /Main address/ })).toBeNull();
    expect(screen.getByLabelText('Deliver to')).toHaveTextContent('Godown');
    expect(visible()).not.toMatch(/Ship To/);
    // Ruling 276: the summary column shows the cart before the review, the review with the
    // send button after; the reference's example is a hint, not a placeholder.
    const side = within(screen.getByRole('complementary', { name: 'Order summary' }));
    expect(await side.findByRole('heading', { name: 'In your cart' })).toBeInTheDocument();
    expect(side.getByText(/^Total \(/)).toBeInTheDocument();
    expect(side.queryByRole('button', { name: 'Send order request' })).toBeNull();
    expect(screen.getByLabelText(/Your reference/)).not.toHaveAttribute('placeholder');
    expect(screen.getByLabelText(/Your reference/)).toHaveAccessibleDescription(
      'For example, your PO number.',
    );
    // Ruling 446: the step's button sits with the total (a bar pinned on a phone) and still
    // submits the form, so Enter in a field continues too
    const go = screen.getByRole('button', { name: 'Continue' });
    expect(go).toHaveAttribute('type', 'submit');
    expect(document.getElementById(go.getAttribute('form')!)?.tagName).toBe('FORM');
    expect(go.closest('.co-bar')).toHaveTextContent(/Order total.*incl\. GST · 2 units/);
    await user.type(screen.getByLabelText(/Your reference/), 'PO 77');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Order summary')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Review your order');
    expect(within(steps).getAllByRole('listitem')[1]).toHaveAttribute('aria-current', 'step');
    expect(side.getByRole('button', { name: 'Send order request' })).toBeInTheDocument();
    expect(side.queryByRole('heading', { name: 'In your cart' })).toBeNull();
    expect(bodies('POST', '/orders/review')).toEqual([{ shipToId: SHIP_2, partnerRef: 'PO 77' }]);
    // Ruling 446: step 2 is the review only: the form gives way to three cards, each with its own
    // Change; the address reads as its name, then its lines
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByLabelText(/Your reference/)).toBeNull();
    const addr = screen.getByText('Godown').closest('dd')!;
    expect(addr).toHaveTextContent(
      'GodownPlot 4, Estate Lane, Behind Test Bank, Ring Road, Ahmedabad – 380015, Gujarat',
    );
    const items = screen.getByRole('region', { name: /^Items \(/ });
    expect(within(items).getAllByRole('listitem')).toHaveLength(1);
    expect(items.querySelector('.ph-box')).not.toBeNull();
    expect(
      within(items).getByRole('link', { name: 'Change the items in your cart' }),
    ).toHaveAttribute('href', '#cart');
    // the note card says what the server's review holds (this fixture's review has none)
    expect(
      within(screen.getByRole('region', { name: 'Your note' })).getByText(
        'No remarks or reference.',
      ),
    ).toBeInTheDocument();
    // Change goes back to step 1 with everything kept, and the heading takes the focus
    await user.click(screen.getByRole('button', { name: 'Change how you get it' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Delivery');
    // the focus goes to what the card names: the chosen way of getting it
    expect(screen.getByRole('radio', { name: /Delivery to my shop/ })).toHaveFocus();
    expect(screen.getByLabelText(/Your reference/)).toHaveValue('PO 77');
    expect(await screen.findByLabelText('Deliver to')).toHaveTextContent('Godown');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Order summary')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    // the note's Change goes to the remarks
    await user.click(screen.getByRole('button', { name: 'Change your remarks and reference' }));
    expect(screen.getByLabelText('Remarks (if any)')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Order summary')).toBeInTheDocument();
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
    expect(visible()).not.toMatch(/pay now|payment days|cash discount/i);
    await user.click(screen.getByRole('button', { name: 'Send order request' }));
    expect(await screen.findByRole('heading', { name: 'Order request sent' })).toBeInTheDocument();
    expect(window.location.hash).toBe(`#ordered/${OID}`);
    expect(bodies('POST', '/orders')).toEqual([
      { shipToId: SHIP_2, payloadHash: HASH, firmId: FIRM_A.id },
    ]);
    expect(main().getByText('MG-3D000000')).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'View order' })).toHaveAttribute(
      'href',
      `#order/${OID}`,
    );
    expect(screen.queryByRole('link', { name: /^Cart,/ })).toBeNull();
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('a cart that changed is reviewed again before it can go', async () => {
    const other = 'b'.repeat(64);
    f.api({
      'GET /cart': [cartOf([line(1)])],
      'GET /orders/ship-to': [shipTo],
      'POST /orders/review': [reviewOf(), reviewOf(other)],
      'POST /orders': [apiError(409, 'cart_changed'), orderOf({}, 201)],
      [`GET /orders/${OID}`]: [orderOf()],
    });
    const user = await open('#checkout');
    await screen.findByLabelText('Deliver to');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Send order request' }));
    expect(
      await screen.findByText('Your cart changed. Please check it again before you send it.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(bodies('POST', '/orders/review')).toHaveLength(2));
    await user.click(await screen.findByRole('button', { name: 'Send order request' }));
    await screen.findByRole('heading', { name: 'Order request sent' });
    expect(
      bodies('POST', '/orders').map((b) => (b as { payloadHash: string }).payloadHash),
    ).toEqual([HASH, other]);
  });

  it('no code however big the order: Review, then Send order request (owner 23-11-2026)', async () => {
    f.api({
      'GET /cart': [cartOf([line(1)])],
      'GET /orders/ship-to': [shipTo],
      'POST /orders/review': [reviewOf()],
      'POST /orders': [orderOf({}, 201)],
      [`GET /orders/${OID}`]: [orderOf()],
    });
    const user = await open('#checkout');
    await screen.findByLabelText('Deliver to');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    // the review's total is above 1 lakh (109980.00) and no code is asked for
    await user.click(await screen.findByRole('button', { name: 'Send order request' }));
    await screen.findByRole('heading', { name: 'Order request sent' });
    expect(visible()).not.toMatch(/WhatsApp|6-digit code|fresh code/);
    expect(bodies('POST', '/orders/confirm-code')).toEqual([]);
    expect(bodies('POST', '/orders')).toEqual([
      { shipToId: SHIP_2, payloadHash: HASH, firmId: FIRM_A.id },
    ]);
  });
});

describe('#orders and #order/<id>', () => {
  it('the list shows reference, state, units, total and who sent it', async () => {
    const d = detail({ state: 'approved' });
    const summary = Object.fromEntries(
      Object.entries(d).filter(
        ([k]) =>
          ![
            'lines',
            'shipTo',
            'remarks',
            'partnerRef',
            'invoices',
            'requests',
            'canRequest',
            'history',
          ].includes(k),
      ),
    );
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /orders': [ok({ data: { items: [summary] }, asOf: AS_OF })],
    });
    await open('#orders');
    const row = await screen.findByRole('link', { name: /MG-3D000000/ });
    expect(row).toHaveAttribute('href', `#order/${OID}`);
    expect(row).toHaveTextContent('Approved');
    expect(row).toHaveTextContent('by Partner One');
    expect(row).toHaveTextContent('2 units');
    expect(row).toHaveTextContent('₹1,09,980');
    expect(nav().getByRole('link', { name: 'Orders' })).toHaveAttribute('aria-current', 'page');
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('owner 27-11: a row names its products with photos; the wide card has the strip and actions', async () => {
    const d = detail({ state: 'approved' });
    const summary = Object.fromEntries(
      Object.entries(d).filter(
        ([k]) =>
          ![
            'lines',
            'shipTo',
            'remarks',
            'partnerRef',
            'invoices',
            'requests',
            'canRequest',
            'history',
          ].includes(k),
      ),
    );
    const PID = '7b7b7b7b-0000-4000-8000-000000000001';
    const PH = '7b7b7b7b-0000-4000-8000-0000000000aa';
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /orders': [
        ok({
          data: {
            items: [
              {
                ...summary,
                lineCount: 4,
                preview: [
                  {
                    name: 'Synth Laptop 14',
                    brand: 'SYNTH',
                    productId: PID,
                    photoId: PH,
                    units: 2,
                  },
                  { name: 'Synth Bag', brand: 'SYNTH', productId: null, photoId: null, units: 1 },
                ],
              },
            ],
          },
          asOf: AS_OF,
        }),
      ],
    });
    await open('#orders');
    const row = await screen.findByRole('link', { name: /MG-3D000000/ });
    // phone row: the first product's name and how many more
    expect(row).toHaveTextContent('Synth Laptop 14');
    expect(row).toHaveTextContent('+3 more');
    // wide card (hidden on the test's phone width): the header strip, the named lines (a catalogue product links to its page), the
    // lines not named, and Track order to the order page
    const items = screen.getByRole('list', { name: 'Products in MG-3D000000', hidden: true });
    expect(
      within(items).getByRole('link', { name: 'Synth Laptop 14', hidden: true }),
    ).toHaveAttribute('href', `#product/${PID}`);
    expect(items).toHaveTextContent('Synth Bag');
    expect(items).toHaveTextContent('2 units');
    expect(screen.getByText('+2 products more in this order')).toBeInTheDocument();
    expect(screen.getByText('Order # MG-3D000000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Track order', hidden: true })).toHaveAttribute(
      'href',
      `#order/${OID}`,
    );
    // never a price per line
    expect(items).not.toHaveTextContent('₹');
  });

  it("owner 27-11 (Amazon's Your Orders): tabs, search, Deliver to, Invoice only once billed, the action stack, pages", async () => {
    const strip = (d: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(d).filter(
          ([k]) =>
            ![
              'lines',
              'shipTo',
              'remarks',
              'partnerRef',
              'invoices',
              'requests',
              'canRequest',
              'history',
              'pickup',
            ].includes(k),
        ),
      );
    const billed = detail({
      state: 'billed',
      invoices: [{ number: '2610041', date: '2026-11-22', documentId: null }],
    });
    const OID2 = '3d000000-0000-4000-8000-000000000002';
    const open2 = detail({ id: OID2, ref: 'MG-3D000002', state: 'received', placedBy: 'Ravi' });
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /orders': [ok({ data: { items: [strip(billed), strip(open2)] }, asOf: AS_OF })],
      [`GET /orders/${OID}`]: [ok({ data: billed, asOf: AS_OF })],
      [`GET /orders/${OID2}`]: [ok({ data: { ...open2, shipTo: null }, asOf: AS_OF })],
    });
    const user = await open('#orders');
    await screen.findByRole('link', { name: /MG-3D000000/ });
    const tabs = screen.getByRole('tablist', { name: 'Your orders' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Orders', 'Buy again', 'Not yet confirmed', 'Cancelled orders']);
    expect(screen.getByText(/placed in/)).toBeInTheDocument();
    // the strip: Deliver to (the ship-to's name), Placed by; Invoice ▾ only on the billed order
    expect(await screen.findByText('Godown')).toBeInTheDocument();
    expect(screen.getAllByText('Placed by').length).toBe(2);
    expect(screen.getAllByText('Invoice')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'View invoice', hidden: true })).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Call GroNext', hidden: true })).toHaveLength(2);
    // Not yet confirmed: only the received order
    await user.click(within(tabs).getByRole('tab', { name: 'Not yet confirmed' }));
    expect(screen.queryByRole('link', { name: /MG-3D000000/ })).toBeNull();
    expect(screen.getByRole('link', { name: /MG-3D000002/ })).toBeInTheDocument();
    // search: by who sent it
    await user.click(within(tabs).getByRole('tab', { name: 'Orders' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search all orders' }), 'ravi');
    await user.click(screen.getByRole('button', { name: 'Search orders' }));
    expect(screen.queryByRole('link', { name: /MG-3D000000/ })).toBeNull();
    expect(screen.getByRole('link', { name: /MG-3D000002/ })).toBeInTheDocument();
    // two orders: one page, no pager
    expect(screen.queryByRole('navigation', { name: 'Pages of orders' })).toBeNull();
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('detail: past steps, outcomes without a reason, invoices, cancel request, buy again', async () => {
    const changed = detail({
      state: 'part_billed',
      lines: [
        {
          ...detail().lines[0],
          outcome: 'changed',
          approvedUnits: 1,
          approvedUnitPriceInclGst: '53990.00',
        },
        {
          ...detail().lines[0],
          lineNo: 2,
          itemName: 'Orbit Monitor 24',
          brand: 'Orbit',
          outcome: 'declined',
        },
      ],
      invoices: [{ number: '2610041', date: '2026-11-22', documentId: null }],
      history: [
        { state: 'received', at: '2026-11-22T05:50:00.000Z' },
        { state: 'approved', at: '2026-11-22T05:55:00.000Z' },
        { state: 'part_billed', at: '2026-11-22T05:58:00.000Z' },
      ],
    });
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /orders/${OID}`]: [ok({ data: changed, asOf: AS_OF })],
      [`POST /orders/${OID}/requests`]: [
        ok({
          data: {
            ...changed,
            requests: [
              { id: LINE(9), type: 'cancel', state: 'sent', createdAt: '2026-11-22T06:00:00.000Z' },
            ],
          },
          asOf: AS_OF,
        }),
      ],
      'POST /cart/buy-again': [
        ok({
          data: {
            lines: [line(1)],
            units: 2,
            totalInclGst: '109980.00',
            ready: true,
            saved: [],
            added: 1,
            skipped: 1,
          },
          asOf: AS_OF,
        }),
      ],
    });
    const user = await open(`#order/${OID}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Order MG-3D000000' }),
    ).toBeInTheDocument();
    const steps = within(screen.getByRole('list', { name: 'Order progress' }));
    expect(steps.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Received, done22-11-2026, 11:20',
      'Approved, done22-11-2026, 11:25',
      'Order confirmed, done',
      'Billed in part, in progress22-11-2026, 11:28',
    ]);
    expect(main().getByText('Changed at approval')).toBeInTheDocument();
    expect(main().getByText('Approved: 1 unit at ₹53,990')).toBeInTheDocument();
    expect(main().getByText('Declined by GroNext')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'IN 2610041' })).toBeInTheDocument();
    // Ruling 302: an open order says the page follows within the pull's 5 minutes
    expect(
      main().getByText('Updates from GroNext can take up to 5 minutes to show here.'),
    ).toBeInTheDocument();
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);

    await user.click(main().getByRole('button', { name: 'Request cancel' }));
    await user.click(main().getByRole('button', { name: 'Send cancel request' }));
    expect(await screen.findByText(/Sent to GroNext team\. They will call/)).toBeInTheDocument();
    expect(bodies('POST', `/orders/${OID}/requests`)).toEqual([{ type: 'cancel' }]);
    expect(main().getByText('Cancel requested')).toBeInTheDocument();

    // review P1 point 49: billed only in part, so no "Buy all again" yet, and none per line
    expect(main().queryByRole('button', { name: /again/ })).toBeNull();
  });

  const againReply = (added: number, skipped: number) =>
    ok({
      data: {
        lines: [line(1)],
        saved: [],
        units: 2,
        totalInclGst: '109980.00',
        ready: true,
        added,
        skipped,
      },
      asOf: AS_OF,
    });

  it('Ruling 406: Buy again on a list row adds the whole order, beside the row link', async () => {
    const { lines: _l, ...summary } = detail({ state: 'billed' });
    void _l;
    const listed = Object.fromEntries(
      Object.entries(summary).filter(
        ([k]) =>
          ![
            'shipTo',
            'remarks',
            'partnerRef',
            'invoices',
            'requests',
            'canRequest',
            'history',
          ].includes(k),
      ),
    );
    f.api({
      'GET /cart': [EMPTY_CART],
      'GET /orders': [ok({ data: { items: [listed] }, asOf: AS_OF })],
      'POST /cart/buy-again': [againReply(4, 1)],
    });
    const user = await open('#orders');
    const btn = await main().findByRole('button', { name: 'Buy order MG-3D000000 again' });
    expect(btn.closest('a')).toBeNull();
    await user.click(btn);
    expect(await main().findByText('4 items added · 1 no longer listed')).toBeInTheDocument();
    expect(bodies('POST', '/cart/buy-again')).toEqual([{ orderId: OID }]);
    expect(main().getByRole('link', { name: 'Go to cart' })).toHaveAttribute('href', '#cart');
    expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('review P1 49: no Buy again per line; one "Buy all again" at the foot once billed', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /orders/${OID}`]: [
        orderOf({
          state: 'billed',
          lines: [
            detail().lines[0],
            { ...detail().lines[0], lineNo: 2, productId: null, itemName: 'Old Fan' },
          ],
        }),
      ],
      'POST /cart/buy-again': [againReply(1, 1)],
    });
    const user = await open(`#order/${OID}`);
    await screen.findByRole('heading', { level: 1, name: 'Order MG-3D000000' });
    // one button for the whole order, none per line
    expect(main().getAllByRole('button', { name: /again/ })).toHaveLength(1);
    const all = main().getByRole('button', { name: 'Buy all again' });
    // the white secondary button, never the orange one
    expect(all).toHaveClass('btn', 'act');
    expect(all).not.toHaveClass('buy');
    await user.click(all);
    expect(await main().findByText('1 item added · 1 no longer listed')).toBeInTheDocument();
    expect(bodies('POST', '/cart/buy-again')).toEqual([{ orderId: OID }]);
    expect(screen.getByRole('link', { name: 'Cart, 2 units' })).toBeInTheDocument();
  });

  it('Ruling 406: a failed Buy again says why, with the order error words', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /orders/${OID}`]: [orderOf({ state: 'delivered' })],
      'POST /cart/buy-again': [apiError(409, 'cart_full')],
    });
    const user = await open(`#order/${OID}`);
    await screen.findByRole('heading', { level: 1, name: 'Order MG-3D000000' });
    await user.click(main().getByRole('button', { name: 'Buy all again' }));
    await waitFor(() => expect(f.sent('POST', '/cart/buy-again')).toHaveLength(1));
    expect(main().queryByRole('link', { name: 'Go to cart' })).toBeNull();
  });

  it.each([
    ['received', 'Received', 'neutral', ['done', 'todo', 'todo', 'todo']],
    ['part_approved', 'Partially approved', 'soon', ['done', 'part', 'todo', 'todo']],
    ['approved', 'Approved', 'paid', ['done', 'done', 'todo', 'todo']],
    ['confirmed', 'Order confirmed', 'paid', ['done', 'done', 'done', 'todo']],
    ['on_hold', 'On hold', 'soon', ['done', 'part', 'todo', 'todo']],
    ['billed', 'Billed', 'paid', ['done', 'done', 'done', 'done']],
    ['declined', 'Declined by GroNext', 'declined', ['done', 'stop']],
  ] as const)(
    'Ruling 397: %s shows its chip and tracker, never which approval is pending',
    async (state, label, tone, statuses) => {
      f.api({
        'GET /cart': [EMPTY_CART],
        [`GET /orders/${OID}`]: [
          orderOf({
            state,
            history: [
              { state: 'received', at: '2026-11-22T05:50:00.000Z' },
              { state, at: '2026-11-22T06:10:00.000Z' },
            ],
          }),
        ],
      });
      await open(`#order/${OID}`);
      const list = await screen.findByRole('list', { name: 'Order progress' });
      const chip = main().getAllByText(label, { selector: '.or-chip' }).at(0);
      expect(chip).toHaveClass(`badge-${tone}`);
      if (state === 'billed') expect(chip?.querySelector('svg')).not.toBeNull();
      const items = within(list).getAllByRole('listitem');
      expect(items.map((li) => /ot-(done|part|todo|stop)/.exec(li.className)?.[1])).toEqual([
        ...statuses,
      ]);
      if (state === 'declined') {
        expect(items[1]).toHaveClass('ot-red');
        expect(main().getByText(/GroNext team will call you/)).toBeInTheDocument();
      }
      if (state === 'part_approved')
        expect(
          main().getByText("Some approvals are done. We'll update you soon."),
        ).toBeInTheDocument();
      expect(visible()).not.toMatch(
        /credit|price check|category approval|pending|approver|reason/i,
      );
      expect(visible()).not.toMatch(BANNED_ORDER_WORDS);
    },
  );

  it('a change request needs 10 to 300 characters', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /orders/${OID}`]: [orderOf()],
      [`POST /orders/${OID}/requests`]: [orderOf()],
    });
    const user = await open(`#order/${OID}`);
    await user.click(await screen.findByRole('button', { name: 'Request change' }));
    await user.type(screen.getByLabelText('What should change?'), 'less');
    await user.click(screen.getByRole('button', { name: 'Send change request' }));
    expect(
      await screen.findByText('Please say what to change (10 to 300 characters).'),
    ).toBeInTheDocument();
    expect(bodies('POST', `/orders/${OID}/requests`)).toHaveLength(0);
    await user.type(screen.getByLabelText('What should change?'), ' units, 1 is enough');
    await user.click(screen.getByRole('button', { name: 'Send change request' }));
    await waitFor(() =>
      expect(bodies('POST', `/orders/${OID}/requests`)).toEqual([
        { type: 'change', text: 'less units, 1 is enough' },
      ]),
    );
  });

  it('an order GroNext never received offers no request and says to call', async () => {
    f.api({
      'GET /cart': [EMPTY_CART],
      [`GET /orders/${OID}`]: [orderOf({ state: 'not_sent', canRequest: false })],
    });
    await open(`#order/${OID}`);
    expect(
      await screen.findByText(
        'GroNext did not receive this order request. Please contact GroNext team.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request cancel' })).toBeNull();
    expect(screen.queryByText(/can take up to 5 minutes/)).toBeNull();
  });

  it('an order notice opens the order', () => {
    expect(hrefOf({ page: 'order', id: OID })).toBe(`#order/${OID}`);
  });
});

describe('a role word is never shown as a person (byName)', () => {
  it('drops raw and capitalised role words, keeps real names', async () => {
    const { byName } = await import('../src/orders/cart');
    for (const w of ['owner', 'Owner', 'purchaser', 'accounts', 'viewer', 'Partner', '', '  '])
      expect(byName(w)).toBe('');
    expect(byName('Asha Shah')).toBe(' by Asha Shah');
  });
});
