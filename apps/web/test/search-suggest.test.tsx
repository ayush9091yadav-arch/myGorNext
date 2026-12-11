// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SEARCHES_PATH } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { card, catHome, catList, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 435 (owner 25-11-2026): the search box suggests words, stores and trending, and
// (owner 11-12-2026) up to four products with the existing read plus suggest=1. Synthetic brands and words only.
const AS_OF = '2026-11-25T05:45:00.000Z';
let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-25T06:00:00.000Z'));
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const HISTORY = {
  recent: ['nimbus laptop 16gb', 'tv 43'],
  trending: ['nimbus laptop', 'air cooler'],
  brands: [
    { slug: 'orbit', name: 'ORBIT' },
    { slug: 'nimbus', name: 'NIMBUS' },
  ],
  phrases: [
    { q: 'laptop', n: 9, g: ['laptops'] },
    { q: 'nimbus', n: 6, g: ['laptops', 'aio'] },
    { q: 'nimbus laptop', n: 5, g: ['laptops'] },
    { q: 'nimbus laptop i5', n: 3, g: ['laptops'] },
    { q: 'nimbus gaming laptop', n: 2, g: ['laptops'] },
    { q: 'orbit laptop', n: 4, g: ['laptops'] },
    { q: 'gaming', n: 2, g: ['laptops', 'aio'] },
  ],
  groups: [
    { slug: 'laptops', name: 'Laptops (18%)', n: 9 },
    { slug: 'aio', name: 'Aio', n: 3 },
  ],
};
const history = () => ok({ data: HISTORY, asOf: AS_OF });
async function open(hash = '#') {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({
    'GET /me': [ok(me())],
    'GET /catalogue/home': [catHome()],
    [`GET ${SEARCHES_PATH}`]: [history()],
    'GET /catalogue/products?q=nim&suggest=1': [
      catList(Array.from({ length: 6 }, (_, i) => card(i + 1))),
    ],
  });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const box = () => screen.getByRole('searchbox', { name: 'Search products' });
const panel = () => screen.findByRole('region', { name: 'Search suggestions' });
const productReads = () =>
  (globalThis.fetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) =>
    /\/catalogue\/products\?(.*&)?(q|suggest)=/.test(u),
  ).length;

describe('Ruling 435: search suggestions (web)', () => {
  it('typing: four products read with suggest=1, then recent, completions, "in" lines, store', async () => {
    const user = await open();
    await user.click(box());
    await user.type(box(), 'nim');
    const p = await panel();
    await new Promise((r) => setTimeout(r, 400)); // past any old typing rest
    expect(productReads()).toBe(1);
    const reads = (globalThis.fetch as unknown as { mock: { calls: [string][] } }).mock.calls
      .map(([u]) => u)
      .filter((u) => /\/catalogue\/products\?/.test(u));
    expect(reads[0]).toContain('suggest=1');
    expect(
      within(await screen.findByRole('list', { name: 'Products' })).getAllByRole('link'),
    ).toHaveLength(4);
    const recent = within(p).getByRole('list', { name: 'Your recent searches' });
    expect(within(recent).getByRole('button', { name: 'nimbus laptop 16gb' })).toBeInTheDocument();
    expect(
      within(recent).getByRole('button', { name: 'Remove nimbus laptop 16gb from your searches' }),
    ).toBeInTheDocument();
    // Ruling 438: the matching Trending search after the recent ones, then the store
    const hot = within(p).getByRole('list', { name: 'Trending searches' });
    expect(
      within(hot).getByRole('button', { name: 'nimbus laptop, trending' }),
    ).toBeInTheDocument();
    const words = within(p).getByRole('list', { name: 'Search suggestions for what is typed' });
    expect(
      within(words)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['nimbus', 'nimbus laptop i5', 'nimbus gaming laptop']);
    // a word that is no brand: two "in" lines under the first completion
    await user.clear(box());
    await user.type(box(), 'gam');
    const w2 = within(p).getByRole('list', { name: 'Search suggestions for what is typed' });
    expect(
      within(w2)
        .getAllByRole('button')
        .slice(0, 3)
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['gaming', 'gaming in Laptops', 'gaming in AIO']);
    await user.clear(box());
    await user.type(box(), 'nimbus');
    // stores still shown
    expect(within(p).getByRole('button', { name: 'NIMBUS Store' })).toBeInTheDocument();
  });

  // owner 11-12-2026 (amends Ruling 435): the typed part bold, the rest plain
  it('a completion bolds the typed part, the rest plain', async () => {
    const user = await open();
    await user.click(box());
    await user.type(box(), 'nimbus l');
    const p = await panel();
    const row = within(p).getByRole('button', { name: 'nimbus laptop i5' });
    expect(row.querySelector('.sh-done')?.innerHTML).toBe('<b>nimbus l</b>aptop i5');
  });

  it('tapping a completion searches it; an "in" line opens its group; Enter still lists products', async () => {
    const user = await open();
    f.api({
      'GET /catalogue/products?q=nimbus%20laptop%20i5': [catList([card(1)])],
      'GET /catalogue/products?q=gaming&group=aio': [catList([card(2)])],
      'GET /catalogue/products?q=orb': [catList([card(3)])],
    });
    await user.click(box());
    await user.type(box(), 'nimbus l');
    await user.click(within(await panel()).getByRole('button', { name: 'nimbus laptop i5' }));
    await waitFor(() => expect(window.location.hash).toBe('#products?q=nimbus%20laptop%20i5'));
    expect(box()).toHaveValue('nimbus laptop i5');
    await user.clear(box());
    await user.type(box(), 'gam');
    await user.click(within(await panel()).getByRole('button', { name: 'gaming in AIO' }));
    await waitFor(() => expect(window.location.hash).toBe('#products?q=gaming&group=aio'));
    await user.clear(box());
    await user.type(box(), 'orb{Enter}');
    await waitFor(() => expect(window.location.hash).toBe('#products?q=orb'));
  });

  it('empty box: recent, trending, popular stores A to Z and categories; no products', async () => {
    const user = await open();
    await user.click(box());
    const p = await panel();
    expect(within(p).getByText('Your recent searches')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'tv 43' })).toBeInTheDocument();
    expect(within(p).getByText('Trending')).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'air cooler' })).toBeInTheDocument();
    const stores = within(p).getByRole('list', { name: 'Popular brands' });
    expect(
      within(stores)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['NIMBUS Store', 'ORBIT Store']);
    const cats = within(p).getByRole('list', { name: 'Shop by category' });
    expect(
      within(cats)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Laptops', 'AIO']);
    expect(productReads()).toBe(0);
    await user.click(within(stores).getByRole('button', { name: 'ORBIT Store' }));
    await waitFor(() => expect(window.location.hash).toBe('#brand/orbit'));
  });

  it('arrow keys move through the suggestions', async () => {
    const user = await open();
    await user.click(box());
    await user.type(box(), 'orbit');
    const p = await panel();
    // Ruling 438: the brand's store comes before the completions
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(within(p).getByRole('button', { name: 'ORBIT Store' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(within(p).getByRole('button', { name: 'orbit laptop' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(within(p).getByRole('button', { name: 'ORBIT Store' })).toHaveFocus();
  });
});
