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
