// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BANNED_CATALOGUE_WORDS, type Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PH, PID, card, catList, catProduct, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 408: product badges on the web. Synthetic products only.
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

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

const ALL = {
  offerCount: 1,
  isBestseller: true,
  isNew: true,
  isBack: true,
  bundle: { addOns: [{ name: 'Sleeve', units: 1, category: 'IT' }] },
};
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const badgesOf = (el: Element) =>
  [...el.querySelectorAll('.bdg')].map((b) => b.querySelector('[aria-hidden]')?.textContent);
/** The page's words without the badges (the one allowed stock wording, Ruling 408). */
const textWithoutBadges = () => {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.bdg-list, .sr-only').forEach((n) => n.remove());
  return copy.textContent ?? '';
};

describe('Ruling 408: badges on product cards (web)', () => {
  it('a card shows at most two, by priority, at the top-left of the photo; screen readers hear them', async () => {
    const cards = [
      card(1, ALL),
      card(2, { isNew: true, isBack: true, bundle: ALL.bundle }),
      card(3, { isBack: true }),
      card(4, { bundle: ALL.bundle }),
      card(5),
      card(6, { isBestseller: true }),
    ];
    f.api({ [`GET ${LAPTOPS}`]: [catList(cards, { total: 6 })] });
    await open('#products?category=IT&group=laptops');
    const link = (n: number) =>
      screen.findByRole('link', { name: new RegExp(`Nimbus Book ${n} `) });
    const art = async (n: number) => (await link(n)).querySelector('.pc-art .bdg-card')!;
    // review P0 point 5: the customer offer is last, so two higher badges keep it off the card
    expect(badgesOf(await art(1))).toEqual(['Bestseller', 'New']);
    expect(badgesOf(await art(2))).toEqual(['New', 'Back in stock']);
    expect(badgesOf(await art(3))).toEqual(['Back in stock']);
    expect(badgesOf(await art(4))).toEqual(['Bundle']);
    expect((await link(5)).querySelector('.bdg')).toBeNull();
    expect(badgesOf(await art(6))).toEqual(['Bestseller']);
    expect((await art(1)).querySelector('.bdg-k-offer')).toBeNull();
    // accessible names: the full words
    expect(await link(1)).toHaveAccessibleName(
      expect.stringContaining('Bestseller in its category'),
    );
    expect(await link(6)).toHaveAccessibleName(
      expect.stringContaining('Bestseller in its category'),
    );
    expect(textWithoutBadges()).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(document.body.textContent).not.toMatch(/Buy for/i);
  });

  it('a wide result row shows the card badges and tells a screen reader', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1, ALL)], { total: 1 })] });
    await open('#products?category=IT&group=laptops');
    const row = (await screen.findByRole('heading', { name: /Nimbus Book 1 / })).closest('.rr')!;
    expect(badgesOf(row.querySelector('.rr-art')!)).toEqual(['Bestseller', 'New']);
    expect(row.querySelector('.rr-info .sr-only')).toHaveTextContent(
      'Bestseller in its category. New launch.',
    );
  });

  it('the product page shows every badge that applies, in order', async () => {
    f.api({ [`GET /catalogue/products/${PID(1)}`]: [catProduct(ALL)] });
    await open(`#product/${PID(1)}`);
    await screen.findByRole('heading', { level: 1 });
    const list = screen.getByRole('list', { name: 'Product badges' });
    expect(list).toHaveClass('bdg-page');
    expect(badgesOf(list)).toEqual([
      'Bestseller',
      'New',
      'Back in stock',
      'Bundle',
      'Customer offer',
    ]);
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByText('New launch')).toHaveClass('sr-only');
  });

  it('the Bestsellers quick chip and Show only box filter the list (best=1)', async () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => card(n));
    f.api({
      [`GET ${LAPTOPS}`]: [catList(six, { total: 6 })],
      [`GET ${LAPTOPS}&best=1`]: [catList([card(6, { isBestseller: true }), ...six.slice(0, 4)])],
    });
    const user = await open('#products?category=IT&group=laptops');
    await user.click(await screen.findByRole('button', { name: 'Bestsellers' }));
    await waitFor(() =>
      expect(window.location.hash).toBe('#products?category=IT&group=laptops&best=1'),
    );
    const on = within(await screen.findByRole('list', { name: 'Filters on' }));
    expect(on.getByRole('button', { name: 'Remove Bestsellers' })).toBeInTheDocument();
  });
});

describe('Ruling 408: badges on the Wish List (web)', () => {
  it('a listed line shows its first two badges; a gone line none', async () => {
    const product = (n: number) => ({
      id: PID(n),
      name: `Nimbus Book ${n} i5`,
      brand: 'Nimbus',
      model: null,
      category: 'IT',
      photo: { id: PH(n) },
    });
    f.api({
      'GET /wishlist': [
        ok({
          data: {
            items: [
              {
                id: PID(11),
                product: product(1),
                listed: true,
                badges: ['bestseller', 'new', 'back'],
                addedAt: '2026-11-20T05:00:00.000Z',
              },
              {
                id: PID(12),
                product: { ...product(2), id: null, photo: null },
                listed: false,
                badges: [],
                addedAt: '2026-11-20T05:00:00.000Z',
              },
            ],
          },
          asOf: '2026-11-20T05:30:00.000Z',
        }),
      ],
    });
    await open('#wishlist');
    const name = await screen.findByRole('link', { name: 'Nimbus Book 1 i5' });
    const line = name.closest('.wl')!;
    expect(badgesOf(line)).toEqual(['Bestseller', 'New']);
    expect(document.querySelectorAll('.wl-gone .bdg')).toHaveLength(0);
  });
});
