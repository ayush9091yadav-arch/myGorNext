// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { FIRM_A, PH, PID, card, catHome, catList, fakeApi, me, ok } from './helpers/fake-api';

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
