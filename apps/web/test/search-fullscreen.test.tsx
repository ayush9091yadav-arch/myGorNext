// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SEARCHES_PATH } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { card, catHome, catList, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 439 (owner 25-11-2026): "full screen like amazon can we do search????" On a phone width
// the band search opens as its own screen (back arrow, the box, clear; the panel fills the
// screen; no page and no tab bar around it). A computer keeps the dropdown. Synthetic words only.
const AS_OF = '2026-11-25T05:45:00.000Z';
let f: ReturnType<typeof fakeApi>;

function widthIs(width: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = /min-width:\s*(\d+)px/.exec(q);
    const max = /max-width:\s*(\d+)px/.exec(q);
    const matches = m ? width >= Number(m[1]) : max ? width <= Number(max[1]) : false;
    return {
      matches,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    };
  });
}

beforeEach(() => {
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.documentElement.classList.remove('search-full');
});

const HISTORY = {
  recent: ['nimbus laptop 16gb', 'tv 43'],
  trending: ['nimbus laptop', 'air cooler'],
  brands: [
    { slug: 'orbit', name: 'ORBIT' },
    { slug: 'nimbus', name: 'NIMBUS' },
  ],
  phrases: [
    { q: 'nimbus', n: 6, g: ['laptops'] },
    { q: 'nimbus laptop', n: 5, g: ['laptops'] },
    { q: 'nimbus laptop i5', n: 3, g: ['laptops'] },
  ],
  groups: [{ slug: 'laptops', name: 'Laptops (18%)', n: 9 }],
};
async function open(width: number, hash = '#') {
  widthIs(width);
  window.history.replaceState(null, '', `/${hash}`);
  f.api({
    'GET /me': [ok(me())],
    'GET /catalogue/home': [catHome()],
    [`GET ${SEARCHES_PATH}`]: [ok({ data: HISTORY, asOf: AS_OF })],
  });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const box = () => screen.getByRole('searchbox', { name: 'Search products' });
const form = () => screen.getByRole('search');
const panel = () => screen.findByRole('region', { name: 'Search suggestions' });

describe('Ruling 439: full-screen search on a phone width (web)', () => {
  it('tapping the box opens the search screen: back, the box, the panel; the page is held still', async () => {
    const user = await open(390);
    expect(within(form()).queryByRole('button', { name: 'Back' })).toBeNull();
    await user.click(box());
    expect(form()).toHaveClass('is-full');
    expect(document.documentElement).toHaveClass('search-full');
    expect(within(form()).getByRole('button', { name: 'Back' })).toBeInTheDocument();
    expect(box()).toHaveFocus();
    const p = await panel();
    expect(within(p).getByText('Your recent searches')).toBeInTheDocument();
    expect(within(p).getByText('Popular stores')).toBeInTheDocument();
    expect(within(p).getByText('Shop by category')).toBeInTheDocument();
    // typing: the Ruling 438 suggestions in the same screen
    await user.type(box(), 'nim');
    expect(within(await panel()).getByRole('button', { name: 'NIMBUS Store' })).toBeInTheDocument();
  });

  it('a tap on the blank screen (the box blurs) keeps it open; clear empties the box', async () => {
    const user = await open(390);
    await user.click(box());
    await user.type(box(), 'nim');
    fireEvent.blur(box(), { relatedTarget: null });
    expect(form()).toHaveClass('is-full');
    await user.click(within(form()).getByRole('button', { name: 'Clear search' }));
    expect(box()).toHaveValue('');
    expect(box()).toHaveFocus();
    expect(form()).toHaveClass('is-full');
    expect(within(form()).queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('the back arrow closes it and leaves the page where it was', async () => {
    const user = await open(390, '#shop');
    await user.click(box());
    await waitFor(() => expect(window.history.state).toEqual({ searchOpen: true }));
    await user.click(within(form()).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(form()).not.toHaveClass('is-full'));
    expect(document.documentElement).not.toHaveClass('search-full');
    expect(screen.queryByRole('region', { name: 'Search suggestions' })).toBeNull();
    expect(window.location.hash).toBe('#shop');
  });

  it("the browser's (Android) Back closes it", async () => {
    const user = await open(390);
    await user.click(box());
    await waitFor(() => expect(window.history.state).toEqual({ searchOpen: true }));
    act(() => window.history.back());
    await waitFor(() => expect(form()).not.toHaveClass('is-full'));
  });

  it('a search sent goes to the results (in place of the open screen) and closes it', async () => {
    const user = await open(390, '#shop');
    f.api({ 'GET /catalogue/products?q=nimbus%20laptop%20i5': [catList([card(1)])] });
    await user.click(box());
    await waitFor(() => expect(window.history.state).toEqual({ searchOpen: true }));
    await user.type(box(), 'nimbus laptop i5{Enter}');
    await waitFor(() => expect(window.location.hash).toBe('#products?q=nimbus%20laptop%20i5'));
    expect(form()).not.toHaveClass('is-full');
    // the open screen's history entry became the results: Back goes to the Shop itself
    expect(window.history.state).not.toEqual({ searchOpen: true });
    act(() => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe('#shop'));
    expect(window.history.state).not.toEqual({ searchOpen: true });
    expect(form()).not.toHaveClass('is-full');
  });

  it('a computer keeps the dropdown: no back arrow, no full screen, the blur closes it', async () => {
    const user = await open(1280);
    await user.click(box());
    await panel();
    expect(form()).not.toHaveClass('is-full');
    expect(within(form()).queryByRole('button', { name: 'Back' })).toBeNull();
    expect(window.history.state).not.toEqual({ searchOpen: true });
    fireEvent.blur(form(), { relatedTarget: null });
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Search suggestions' })).toBeNull(),
    );
  });

  it('CSS: the phone width screen covers all (white, fixed), the tab bar hidden; computers untouched', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/account/app.css'), 'utf8');
    const at = css.indexOf('Ruling 439');
    expect(at).toBeGreaterThan(0);
    const block = css.slice(at, at + 2500);
    expect(block).toMatch(/@media \(max-width: 767px\)/);
    expect(block).toMatch(/\.search\.is-full \{[^}]*position: fixed;[^}]*inset: 0;/);
    expect(block).toMatch(/\.search\.is-full \{[^}]*background: var\(--surface\);/);
    expect(block).toMatch(/\.search-full \.tabbar \{\s*display: none;/);
    expect(block).toMatch(/\.search\.is-full \.search-hist,?[^{]*\{[^}]*position: static;/);
    // the rows keep their height (the panel is a grid): the white space is under them
    expect(block).toMatch(/\.search\.is-full \.search-hist,?[^{]*\{[^}]*align-content: start;/);
  });
});
