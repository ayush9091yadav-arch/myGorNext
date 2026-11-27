// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BUSY_TEXT } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { clearAccountCache } from '../src/account/useAccountQuery';
import {
  PID,
  card,
  catHome,
  catList,
  catProduct,
  fakeApi,
  me,
  offerCard,
  ok,
  type Reply,
} from './helpers/fake-api';

// Review P0 (24-11-2026): the busy API (points 62, 63) and the product page's customer offers
// (point 37). Synthetic data only.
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

const busy = (seconds: number): Reply => ({
  status: 429,
  body: {
    error: {
      code: 'rate_limited',
      message: 'Too many requests',
      requestId: 'r',
      details: { retryAfterSeconds: seconds },
    },
  },
});

async function open(hash: string) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(me())] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('review P0 63: /me refused as busy', () => {
  it('keeps the band and the logo, says busy (never the connection), counts down, Try again', async () => {
    f.api({ 'GET /me': [busy(30), ok(me())] });
    render(<App />);
    expect(
      await screen.findByText('myGroNext is busy. Trying again in 30 seconds.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('banner')).toContainElement(screen.getByAltText('myGroNext'));
    expect(document.body.textContent).not.toMatch(/connection/i);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    // signed in on the second ask
    await waitFor(() => expect(f.sent('GET', '/me')).toHaveLength(2));
    await screen.findByRole('navigation', { name: 'Shortcuts' });
  });
});

describe('review P0 62: a page refused as busy waits and asks once more', () => {
  it('one 429: the page loads after the stated wait, with no error shown', async () => {
    const list = '/catalogue/products?category=IT';
    f.api({ [`GET ${list}`]: [busy(1), catList([card(1)], { total: 1 })] });
    await open('#products?category=IT');
    expect(
      await screen.findByRole('link', { name: /Nimbus Book 1 / }, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(f.sent('GET', list)).toHaveLength(2);
    expect(document.body.textContent).not.toContain('could not be loaded');
  });

  it('still refused after the retry: the busy line, never "check your connection"', async () => {
    const list = '/catalogue/products?category=IT';
    f.api({ [`GET ${list}`]: [busy(1)] });
    await open('#products?category=IT');
    expect(await screen.findByText(BUSY_TEXT, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(f.sent('GET', list)).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/connection/i);
  });

  it('look-ahead of the first cards is marked as such; the page reads are not', async () => {
    const list = '/catalogue/products?category=IT&group=laptops';
    const items = [1, 2, 3, 4, 5, 6].map((n) => card(n));
    f.api({ 'GET /catalogue/home': [catHome()], [`GET ${list}`]: [catList(items)] });
    for (const n of [1, 2, 3, 4, 5, 6])
      f.api({ [`GET /catalogue/products/${PID(n)}`]: [catProduct({ id: PID(n) })] });
    await open('#products?category=IT&group=laptops');
    await screen.findByText('Nimbus Book 6 i5 16GB 512GB');
    await waitFor(() => expect(f.sent('GET', `/catalogue/products/${PID(1)}`)).toHaveLength(1));
    expect(f.sent('GET', `/catalogue/products/${PID(1)}`)[0]?.prefetch).toBe(true);
    expect(f.sent('GET', list)[0]?.prefetch).toBeUndefined();
    expect(f.sent('GET', '/me')[0]?.prefetch).toBeUndefined();
  });
});

describe('review P0 37: customer offers on the product page', () => {
  it('one closed row in the middle column, never in the buy box (owner 27-11: specifications below)', async () => {
    f.api({
      [`GET /catalogue/products/${PID(1)}`]: [catProduct({ offers: [offerCard(1)] })],
      'GET /catalogue/home': [catHome()],
    });
    const user = await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    const row = await screen.findByText('Offers for your customer (1)');
    const details = row.closest('details')!;
    expect(details.open).toBe(false);
    // in the middle column (with About this item), outside the buy box; the specifications are
    // their own full-width section under the sheet
    expect(document.querySelector('.pp-mid')!.contains(details)).toBe(true);
    const specs = screen.getByRole('heading', { name: 'Specifications' });
    expect(document.querySelector('.pdp-below')!.contains(specs)).toBe(true);
    expect(document.querySelector('.pp-buy')!.contains(details)).toBe(false);
    expect(document.querySelector('.pp-info')!.contains(details)).toBe(false);
    await user.click(row);
    expect(details.open).toBe(true);
    expect(within(details).getByRole('link', { name: /See all offers/ })).toBeInTheDocument();
    expect(details.textContent).not.toMatch(/buy for/i);
  });
});
