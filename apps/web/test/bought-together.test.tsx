// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { App } from '../src/App';
import { FIRM_A, PID, card, catProduct, fakeApi, me, ok, plainCard } from './helpers/fake-api';

// "Frequently bought together" on the product page. Synthetic products and figures only.
const NOW = new Date('2026-11-22T06:00:00.000Z');
const AS_OF = '2026-11-22T05:45:00.000Z';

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
const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }], features: ON });
async function open(m: Me) {
  window.history.replaceState(null, '', `/#product/${PID(1)}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const bodies = (method: string, path: string): unknown[] =>
  (globalThis.fetch as unknown as Mock).mock.calls
    .filter(
      ([u, i]) =>
        ((i as RequestInit | undefined)?.method ?? 'GET') === method && u === `/v1${path}`,
    )
    .map(([, i]) => JSON.parse(String((i as RequestInit).body ?? '{}')));
const price = (a: string) => ({ price: { amountInclGst: a, from: '2026-11-01' } });
const BAG = card(11, { name: 'Lumen Laptop Bag', ...price('900.00') });
const KB = card(12, { name: 'Lumen Keyboard Combo', ...price('1100.00') });
const cartOk = ok({
  data: { lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] },
  asOf: AS_OF,
});
const section = () => screen.findByRole('region', { name: 'Frequently bought together' });

describe('Frequently bought together (web)', () => {
  it('price role: the product and suggestions ticked, the total, Add all 3 adds each', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ ...price('52000.00'), boughtTogether: [BAG, KB] }),
      ],
      'POST /cart/lines': [cartOk, cartOk, cartOk],
    });
    const user = await open(as('purchaser'));
    const s = within(await section());
    const boxes = s.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).toBeChecked();
    expect(s.getByRole('link', { name: /Lumen Laptop Bag/ })).toHaveAttribute(
      'href',
      `#product/${PID(11)}`,
    );
    expect(s.getByText('₹54,000')).toBeInTheDocument();

    await user.click(s.getByRole('checkbox', { name: /Lumen Keyboard Combo/ }));
    expect(s.getByRole('button', { name: 'Add selected to cart' })).toBeInTheDocument();
    expect(s.getByText('₹52,900')).toBeInTheDocument();
    await user.click(s.getByRole('checkbox', { name: /Lumen Keyboard Combo/ }));

    await user.click(s.getByRole('button', { name: 'Add all 3 to cart' }));
    expect(await s.findByText(/3 added to your cart/)).toBeInTheDocument();
    expect(bodies('POST', '/cart/lines')).toEqual([
      { productId: PID(1), units: 1 },
      { productId: PID(11), units: 1 },
      { productId: PID(12), units: 1 },
    ]);
  });

  it('nothing ticked: the button is off', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ ...price('52000.00'), boughtTogether: [BAG, KB] }),
      ],
    });
    const user = await open(as('owner'));
    const s = within(await section());
    for (const b of s.getAllByRole('checkbox')) await user.click(b);
    expect(s.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
  });

  it('Accounts and Viewer: the products and names, no figure, no checkbox, no button', async () => {
    for (const role of ['accounts', 'viewer'] as const) {
      const body = catProduct({
        boughtTogether: [plainCard(11, { name: 'Lumen Laptop Bag' }), plainCard(12)],
      }).body as { data: Record<string, unknown>; asOf: string };
      const { price: _p, ...data } = body.data;
      void _p;
      f.api({ [`GET /catalogue/products/${PID(1)}`]: [ok({ data, asOf: body.asOf })] });
      await open(as(role));
      const el = await section();
      const s = within(el);
      expect(s.getByText('Lumen Laptop Bag')).toBeInTheDocument();
      expect(s.queryAllByRole('checkbox')).toEqual([]);
      expect(s.queryByRole('button')).toBeNull();
      expect(el.textContent).not.toMatch(/₹|Total/);
      cleanup();
    }
  });

  it('hidden with fewer than 2 suggestions, or none (an older API)', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({ ...price('52000.00'), boughtTogether: [BAG] }),
      ],
    });
    await open(as('owner'));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Frequently bought together' })).toBeNull();
    cleanup();
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct(price('52000.00'))] });
    await open(as('owner'));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Frequently bought together' })).toBeNull();
  });

  it('a product on price request is shown but never ticked or added', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [
        catProduct({
          price: { amountInclGst: null, from: null },
          boughtTogether: [BAG, KB],
        }),
      ],
      'POST /cart/lines': [cartOk, cartOk],
    });
    const user = await open(as('owner'));
    const s = within(await section());
    expect(s.getAllByRole('checkbox')).toHaveLength(2);
    await user.click(s.getByRole('button', { name: 'Add both to cart' }));
    await s.findByText(/2 added to your cart/);
    expect(bodies('POST', '/cart/lines')).toEqual([
      { productId: PID(11), units: 1 },
      { productId: PID(12), units: 1 },
    ]);
  });
});
