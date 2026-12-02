// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SEARCHES_PATH } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import { card, catHome, catList, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 424: brand searches open the brand's store, as on Amazon (web).
const AS_OF = '2026-11-24T05:45:00.000Z';
let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-24T06:00:00.000Z'));
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  clearAccountCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const BRANDS = [
  { slug: 'hp', name: 'HP' },
  { slug: 'dell', name: 'DELL' },
  { slug: 'dell-commercial', name: 'DELL COMMERCIAL' },
  { slug: 'nimbus', name: 'NIMBUS' },
];
const history = () => ok({ data: { recent: [], trending: [], brands: BRANDS }, asOf: AS_OF });
async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(me())], 'GET /catalogue/home': [catHome()] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}
const box = () => screen.getByRole('searchbox', { name: 'Search products' });

describe('brand search (Ruling 424, web)', () => {
  it('typing a brand suggests "HP Store"; picking it opens the store', async () => {
    f.api({ [`GET ${SEARCHES_PATH}`]: [history()] });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'h');
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    const pick = within(p).getByRole('button', { name: 'HP Store' });
    expect(pick.querySelector('img')?.getAttribute('src')).toContain('hp');
    await user.click(pick);
    await waitFor(() => expect(window.location.hash).toBe('#brand/hp'));
  });

  it('an alias suggests its brand once: "dell comm" -> Dell Store', async () => {
    f.api({ [`GET ${SEARCHES_PATH}`]: [history()] });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'dell comm');
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(
      within(p)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Dell Store']);
  });

  it('searching the brand alone opens its store; any case, spaces trimmed', async () => {
    f.api({ [`GET ${SEARCHES_PATH}`]: [history()] });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), '  Hp {Enter}');
    await waitFor(() => expect(window.location.hash).toBe('#brand/hp'));
    expect(f.sent('GET', '/catalogue/products?q=Hp')).toHaveLength(0);
  });

  it('"nimbus laptop" shows the products with "Visit the NIMBUS Store" on top', async () => {
    f.api({
      [`GET ${SEARCHES_PATH}`]: [history()],
      'GET /catalogue/products?q=nimbus%20laptop': [
        catList([card(1), card(2)], { store: { slug: 'nimbus', name: 'NIMBUS', exact: false } }),
      ],
    });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'nimbus laptop{Enter}');
    const link = await screen.findByRole('link', { name: /Visit the NIMBUS Store/ });
    expect(link).toHaveAttribute('href', '#brand/nimbus');
    await screen.findAllByText('Nimbus Book 1 i5 16GB 512GB');
  });
});

// Ruling 438 (owner 25-11-2026, on the phone): no model codes; brand search; related like Amazon.
describe('search panel (Ruling 438, web)', () => {
  const words = () =>
    ok({
      data: {
        recent: ['hp laptop', '14-ht0050tu'],
        trending: ['hp victus', '15-fd1458tu', 'laptop'],
        brands: BRANDS,
        phrases: [
          { q: 'hp', n: 9, g: ['laptop', 'aio'] },
          { q: 'hp laptop', n: 7, g: ['laptop'] },
          { q: 'hp aio', n: 2, g: ['aio'] },
          { q: 'hp laptop i5', n: 3, g: ['laptop'] },
          { q: 'laptop', n: 9, g: ['laptop'] },
        ],
        groups: [
          { slug: 'laptop', name: 'Laptop', n: 9 },
          { slug: 'aio', name: 'Aio', n: 2 },
        ],
      },
      asOf: AS_OF,
    });
  const rows = (p: HTMLElement) =>
    within(p)
      .getAllByRole('button')
      .filter((b) => !b.getAttribute('aria-label')?.startsWith('Remove'))
      .map((b) => b.textContent);

  it('typing "hp": recent, trending, HP Store, then the brand\'s categories; no code', async () => {
    f.api({ [`GET ${SEARCHES_PATH}`]: [words()] });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), 'hp');
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(rows(p)).toEqual(['hp laptop', 'hp victus', 'HP Store', 'hp', 'hp aio', 'hp laptop i5']);
    expect(p.textContent).not.toMatch(/14-ht|15-fd/);
  });

  it('typing a model code shows only "Search for", which searches it', async () => {
    f.api({
      [`GET ${SEARCHES_PATH}`]: [words()],
      'GET /catalogue/products?q=14-ht': [catList([card(1)])],
    });
    const user = await open('#');
    await user.click(box());
    await user.type(box(), '14-ht');
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(rows(p)).toEqual(['Search for ‘14-ht’']);
    await user.click(within(p).getByRole('button'));
    await waitFor(() => expect(f.sent('GET', '/catalogue/products?q=14-ht')).toHaveLength(1));
  });

  it('the empty box: recent and trending without codes, Popular stores, categories', async () => {
    f.api({ [`GET ${SEARCHES_PATH}`]: [words()] });
    const user = await open('#');
    await user.click(box());
    const p = await screen.findByRole('region', { name: 'Search suggestions' });
    expect(p.textContent).not.toMatch(/14-ht|15-fd/);
    expect(within(p).getByRole('button', { name: 'hp laptop' })).toBeTruthy();
    expect(within(p).getByRole('button', { name: 'HP Store' })).toBeTruthy();
    expect(within(p).getByRole('button', { name: 'Laptop' })).toBeTruthy();
    await user.click(within(p).getByRole('button', { name: 'HP Store' }));
    await waitFor(() => expect(window.location.hash).toBe('#brand/hp'));
  });
});
