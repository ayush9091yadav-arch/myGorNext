// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PID, card, catList, catProduct, catSimilar, fakeApi, me, ok } from './helpers/fake-api';

/** Ruling 415: spec chips under the title and the spec-based "Similar products" row. */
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

const FRIDGE = 'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue';
const CHIPS = [
  { label: 'Capacity', value: '187 L' },
  { label: 'Cooling', value: 'Direct cool' },
  { label: 'Door', value: 'Single door' },
  { label: 'Energy', value: '3 star' },
];

async function open(routes: Record<string, unknown[]>) {
  window.history.replaceState(null, '', `/#product/${PID(1)}`);
  f.api({ 'GET /me': [ok(me())], ...routes } as Parameters<typeof f.api>[0]);
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: FRIDGE });
}
const base = (similar: unknown) => ({
  [`GET /catalogue/products/${PID(1)}`]: [catProduct({ name: FRIDGE, specs: CHIPS })],
  'GET /catalogue/products?group=laptops': [catList([card(1)])],
  'GET /catalogue/products?brand=nimbus': [catList([card(1)])],
  'GET /catalogue/products?group=laptops&has=offer': [catList([card(1)])],
  [`GET /catalogue/products/${PID(1)}/similar`]: [similar],
});

describe('similar products and spec chips (Ruling 415)', () => {
  it('owner 27-11: the key specs read as Top highlights (no chips under the title)', async () => {
    await open(base(catSimilar([])));
    const hl = within(screen.getByRole('region', { name: 'Top highlights' }));
    expect(hl.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '187 L capacity',
      'Direct cool',
      'Single door',
      '3 Star energy rating',
    ]);
    expect(screen.queryByRole('list', { name: 'Key specs' })).toBeNull();
  });

  it('a spec match: up to 8 cards in the API order, each with its "why similar" line', async () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      card(i + 2, { name: `Fridge ${i + 2}`, why: `${190 + i} L · DC · 2 Star · Single door` }),
    );
    await open(base(catSimilar(items)));
    const row = await screen.findByRole('region', { name: 'Products related to this item' });
    const links = within(row)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h?.startsWith('#product/'));
    expect(links).toEqual(items.map((c) => `#product/${c.id}`));
    expect(row).toHaveTextContent('190 L · DC · 2 Star · Single door');
    expect(row).toHaveTextContent('197 L · DC · 2 Star · Single door');
    expect(row).not.toHaveTextContent('Matched by product type');
  });

  it('a lower-confidence match says so', async () => {
    await open(base(catSimilar([card(2, { why: null }), card(3, { why: null })], 'group')));
    const row = await screen.findByRole('region', { name: 'Products related to this item' });
    expect(row).toHaveTextContent('Matched by product type, not by specs');
  });

  it('no row when the API has no matches; no chips when none were read', async () => {
    window.history.replaceState(null, '', `/#product/${PID(1)}`);
    f.api({
      'GET /me': [ok(me())],
      ...base(catSimilar([])),
      [`GET /catalogue/products/${PID(1)}`]: [catProduct({ name: FRIDGE })],
    } as Parameters<typeof f.api>[0]);
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: FRIDGE });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region', { name: 'Products related to this item' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Top highlights' })).toBeNull();
  });
});
