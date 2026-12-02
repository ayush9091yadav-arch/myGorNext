// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me, Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, PH, PID, fakeApi, me, ok } from './helpers/fake-api';

// Owner 25-11: a cart line's photo and name open the product's page (Amazon); the stepper,
// Remove, Save for later, Move to cart, Delete and the price keep their own taps. Synthetic data.

const AS_OF = '2026-11-25T05:45:00.000Z';
const LINE = (n: number) => `6f000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me =>
  me({
    role,
    firms: [{ ...FIRM_A, role }],
    features: { deliveries: false, messages: false, ordering: true },
  });

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(as('owner'))] });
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
      totalInclGst: '109980.00',
      ready: lines.every((l) => l.problem === null),
      saved,
    },
    asOf: AS_OF,
  });
const gone = (n: number) =>
  line(n, { problem: 'not_listed', unitPriceInclGst: null, lineTotalInclGst: null });

describe('#cart: the photo and the name open the product (owner 25-11)', () => {
  it('a cart line: "Open <name>" links to the product page; the photo goes there too', async () => {
    f.api({ 'GET /cart': [cartOf([line(1)])] });
    const user = await open('#cart');
    const lines = within(await screen.findByRole('list', { name: 'Products in your cart' }));
    const name = lines.getByRole('link', { name: 'Open Nimbus Book 1 i5 16GB 512GB' });
    expect(name).toHaveAttribute('href', `#product/${PID(1)}`);
    // The photo is the same link for a finger or a mouse, one stop for the keyboard
    const art = document.querySelector('.ct-art');
    expect(art?.tagName).toBe('A');
    expect(art).toHaveAttribute('href', `#product/${PID(1)}`);
    expect(art).toHaveAttribute('tabindex', '-1');
    // The stepper, Delete, Save for later and the price are never inside the link
    for (const b of [
      lines.getByRole('button', { name: /Delete Nimbus Book 1/ }),
      lines.getByRole('button', { name: /Save Nimbus Book 1 .* for later/ }),
      lines.getByRole('group', { name: /Units of Nimbus Book 1/ }),
    ])
      expect(b.closest('a')).toBeNull();
    for (const p of document.querySelectorAll('.ct-price, .ct-price-in, .ct-each'))
      expect(p.closest('a')).toBeNull();
    await user.click(name);
    expect(window.location.hash).toBe(`#product/${PID(1)}`);
  });

  it('a saved line opens its product too; Move to cart and Delete stay buttons', async () => {
    f.api({ 'GET /cart': [cartOf([line(1)], [line(2)])] });
    await open('#cart');
    const saved = within(await screen.findByRole('list', { name: 'Saved for later' }));
    expect(saved.getByRole('link', { name: 'Open Nimbus Book 2 i5 16GB 512GB' })).toHaveAttribute(
      'href',
      `#product/${PID(2)}`,
    );
    expect(
      saved.getByRole('button', { name: /Move Nimbus Book 2 .* to cart/ }).closest('a'),
    ).toBeNull();
    expect(saved.getByRole('button', { name: /Delete Nimbus Book 2/ }).closest('a')).toBeNull();
  });

  it('a product no longer offered is not a link, in the cart or saved, and shows no error', async () => {
    f.api({ 'GET /cart': [cartOf([gone(3)], [gone(4)])] });
    await open('#cart');
    await screen.findByRole('list', { name: 'Saved for later' });
    expect(screen.queryByRole('link', { name: /Open Nimbus Book [34]/ })).toBeNull();
    expect(
      document.querySelector('a.ct-art, a.ct-name, a.ct-saved-art, a.ct-saved-name'),
    ).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the name is a 44 px target with the focus ring (no outline removed)', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/orders/orders.css'), 'utf8');
    expect(css).toMatch(/\.cl-name\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.cl-art\s*\{[^}]*min-height:\s*44px/);
    expect(css).not.toMatch(/\.cl-(name|art)[^{]*\{[^}]*outline:\s*(none|0)/);
    // owner 27-11: the Amazon cart's own classes keep the same 44 px targets
    const v2 = readFileSync(join(import.meta.dirname, '../src/orders/cart-v2.css'), 'utf8');
    expect(v2).toMatch(/\.ct-name\s*\{[^}]*min-height:\s*44px/);
    expect(v2).toMatch(/\.ct-art\s*\{[^}]*min-height:\s*44px/);
    expect(v2).not.toMatch(/\.ct-(name|art)[^{]*\{[^}]*outline:\s*(none|0)/);
  });
});
