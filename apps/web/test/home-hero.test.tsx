// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { type HomeBanner, type QueuedUsageEvent } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { bannerHref } from '../src/account/HomeHero';
import { clearAccountCache, queryCache } from '../src/account/useAccountQuery';
import { usage } from '../src/usage';
import { card, catHome, fakeApi, me, OID, PH, PID, ok, plainCard } from './helpers/fake-api';

// Ruling 419 on the web: shortcuts, banners and the cards over their foot. Synthetic data only.
const NOW = new Date('2026-11-23T06:00:00.000Z');
const AS_OF = '2026-11-23T05:55:00.000Z';

const banner = (n: number, over: Partial<HomeBanner> = {}): HomeBanner => ({
  id: n === 1 ? 'offer-nimbus' : n === 2 ? 'new' : 'bundles',
  source: 'auto',
  headline: n === 1 ? 'Nimbus customer offers' : n === 2 ? 'New launches' : 'Bundles',
  sub: n === 1 ? '2 offers live · till 14 Dec' : '3 added in the last 60 days',
  brand: n === 1 ? 'Nimbus' : null,
  photo: { id: PH(40 + n) },
  image: null,
  target: n === 1 ? { type: 'offers', brand: 'nimbus' } : { type: 'new' },
  ...over,
});
const heroReply = (banners: HomeBanner[], offerPick: unknown = null) =>
  ok({ data: { banners, offerPick }, asOf: AS_OF });

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  f = fakeApi();
  usage.wipe();
});
afterEach(async () => {
  cleanup();
  clearAccountCache();
  await queryCache.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** Polls with real sleeps (the App keeps reading after the first paint). */
async function until<T>(get: () => T | null | false, ms = 4000): Promise<T> {
  for (let waited = 0; waited < ms; waited += 50) {
    const v = get();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out at ${location.hash || 'Home'}`);
}

async function open(m = me(), extra: Record<string, ReturnType<typeof ok>[]> = {}) {
  window.history.replaceState(null, '', '/');
  // Let any hashchange queued by an earlier test fire before the App mounts.
  await new Promise((r) => setTimeout(r, 0));
  f.api({ 'GET /me': [ok(m)], 'GET /catalogue/home': [catHome()], ...extra });
  render(<App />);
  await screen.findByRole('banner');
}

describe('rich Home (Ruling 419, web)', () => {
  // amended by Ruling 424: sections show their icon; Shop by brand the brand logos
  it('shows the shortcut row, in order; icons for sections, a neutral icon for Shop by brand', async () => {
    await open(me(), {
      'GET /catalogue/home/hero': [heroReply([banner(1)], card(7))],
    });
    const nav = await screen.findByRole('navigation', { name: 'Shortcuts' });
    await until(() => nav.querySelectorAll('a')[7]);
    const links = within(nav).getAllByRole('link');
    // review P0 point 3: the dealer's own first, Customer offers (renamed) last
    expect(links.map((a) => a.textContent)).toEqual([
      'Buy again',
      'Outstanding',
      'Letters',
      'Bundles',
      'New launches',
      'Wish List',
      'Brands',
      'Customer offers',
    ]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#bought',
      '#outstanding',
      '#letters',
      '#products?has=bundle',
      '#products?new=1',
      '#wishlist',
      '#shop',
      '#offers',
    ]);
    // New launches is a section: its icon, never a product standing in for it.
    expect(links[4]?.querySelector('img')).toBeNull();
    expect(links[4]?.querySelector('svg')).not.toBeNull();
    expect(links[1]?.querySelector('img')).toBeNull();
    // owner 24-11: Shop by brand features no brand: its own icon, no logo, no picture
    expect(links[6]?.querySelector('img')).toBeNull();
    expect(links[6]?.querySelector('svg')).not.toBeNull();
  });

  it('a Viewer has no Letters; Orders only while ordering is on for an order role', async () => {
    await open(me({ role: 'viewer' }), { 'GET /catalogue/home/hero': [heroReply([])] });
    const nav = await screen.findByRole('navigation', { name: 'Shortcuts' });
    const words = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(words).not.toContain('Letters');
    expect(words).not.toContain('Orders');
  });

  it('banners: a carousel of links with dots; never a price; views and clicks recorded', async () => {
    const sent = vi.spyOn(usage, 'record');
    await open(me(), {
      'GET /catalogue/home/hero': [heroReply([banner(1), banner(2), banner(3)])],
    });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const slides = within(region).getAllByRole('link');
    expect(slides.map((a) => a.getAttribute('href'))).toEqual([
      '#offers?brand=nimbus',
      '#products?new=1',
      '#products?new=1',
    ]);
    expect(region.textContent).toContain('Nimbus customer offers');
    expect(region.textContent).toContain('2 offers live · till 14 Dec');
    expect(region.textContent).not.toMatch(/₹|buy for/i);
    expect(within(region).getAllByRole('button', { name: /^Banner \d of 3$/ })).toHaveLength(3);
    const called = (kind: string, id: string) =>
      sent.mock.calls.some((c) => c[0] === kind && c[1] === id);
    await waitFor(() => expect(called('banner_view', 'offer-nimbus')).toBe(true));
    // The link would navigate (and its hashchange land in the next test): stop it.
    const a = slides[0]!;
    a.addEventListener('click', (e) => e.preventDefault(), { once: true });
    a.click();
    expect(called('banner_click', 'offer-nimbus')).toBe(true);
  });

  it('Ruling 427: a key-visual stage (the art, the logo chip, the eyebrow) and a lit stage (the plate)', async () => {
    const art = {
      wide: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-1600.webp',
      narrow: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-800.webp',
      wideJpg: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-1600.jpg',
      narrowJpg: '/catalogue/brand-art/asus-tuf-a16-red-tunnel-800.jpg',
      w: 1600,
      h: 1054,
      focal: 'center' as const,
      fx: 40,
      fy: 45,
      hasText: false,
      textSide: null,
      alt: 'ASUS TUF A16 in a red tunnel',
    };
    await open(me(), {
      'GET /catalogue/home/hero': [
        heroReply([
          banner(1, {
            id: 'offer-asus',
            headline: 'Customer offers on ASUS TUF Gaming',
            kit: 'asus',
            line: 'asus-tuf',
            art,
            eyebrow: 'TUF Gaming',
          }),
          banner(2, { eyebrow: 'Just added' }),
        ]),
      ],
    });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const [kv, lit] = within(region).getAllByRole('listitem') as HTMLElement[];
    expect(kv).toHaveClass('is-art');
    expect(kv!.style.getPropertyValue('--glow')).toBe('#F6A800');
    const pic = kv!.querySelector('.hh-art img') as HTMLImageElement;
    expect(pic.getAttribute('src')).toContain('asus-tuf-a16-red-tunnel-1600.jpg');
    expect(pic.style.objectPosition).toBe('40% 45%');
    // the art is decoration (the link says the words)
    expect(pic.getAttribute('alt')).toBe('');
    expect(kv!.querySelector('.hh-chip img')?.getAttribute('alt')).toBe('ASUS logo');
    expect(kv!.querySelector('.hh-eyebrow')?.textContent).toBe('TUF Gaming');
    expect(kv!.querySelector('.hh-plate')).toBeNull();
    expect(lit).toHaveClass('is-lit');
    expect(lit!.querySelector('.hh-plate img')).not.toBeNull();
    expect(lit!.querySelector('.hh-chip')).toBeNull();
    expect(region.textContent).not.toMatch(/₹|buy for|%/i);
  });

  it('cards over the banner: buy it again, outstanding due, wish list; no offers card; each only with data', async () => {
    await open(me(), {
      'GET /catalogue/home/hero': [heroReply([banner(1)], card(7, { name: 'Nimbus Pad 11' }))],
      'GET /catalogue/home': [catHome({ boughtBefore: [card(3, { name: 'Nimbus Book 3' })] })],
      'GET /account/outstanding': [
        ok({
          data: {
            overdue: '1200.00',
            dueIn7: '800.00',
            dueLater: '0.00',
            chequesInHand: '0.00',
            total: '2000.00',
            items: [
              {
                id: OID(41),
                kind: 'document',
                code: 'IN',
                number: '9001',
                postedOn: '2026-10-01',
                dueOn: '2026-11-01',
                overdueDays: 22,
                amount: '1200.00',
                open: '1200.00',
                cheque: null,
              },
              {
                id: OID(42),
                kind: 'document',
                code: 'IN',
                number: '9002',
                postedOn: '2026-11-20',
                dueOn: '2026-11-26',
                overdueDays: null,
                amount: '800.00',
                open: '800.00',
                cheque: null,
              },
            ],
          },
          asOf: AS_OF,
        }),
      ],
      'GET /wishlist': [
        ok({
          data: {
            items: [
              {
                id: OID(1),
                product: {
                  id: PID(9),
                  name: 'Nimbus Fan 9',
                  brand: 'Nimbus',
                  model: null,
                  category: 'SDA',
                  photo: { id: PH(9) },
                },
                listed: true,
                addedAt: AS_OF,
              },
            ],
          },
          asOf: AS_OF,
        }),
      ],
    });
    const list = await until(() => document.querySelector('ul.hh-cards'));
    expect(list.getAttribute('aria-label')).toBe('For you');
    await until(() => list.querySelectorAll(':scope > li').length === 3 || null);
    const text = list.textContent ?? '';
    // review P0 point 4: "Offers for you" is gone (its slot is kept for "Your schemes")
    expect(text).not.toContain('Offers for you');
    expect(text).not.toContain('Nimbus Pad 11');
    expect(text).toContain('Buy again');
    expect(text).not.toContain('Buy it again');
    expect(text).toContain('Outstanding due');
    expect(text).toContain('₹2,000.00');
    expect(text).toContain('Due this week');
    expect(text).toContain('₹1,200.00 overdue');
    expect(text).toContain('Wish List');
    // Deliveries is off and there are no orders: no such cards, never an empty one.
    expect(text).not.toContain('Deliveries');
    expect(text).not.toContain('Your orders');
  });

  it('review P0 4: the offer pick is never shown, for a Viewer either', async () => {
    await open(me({ role: 'viewer' }), {
      'GET /catalogue/home/hero': [heroReply([banner(1)], plainCard(7, { name: 'Nimbus Pad 11' }))],
      'GET /catalogue/home': [catHome({ boughtBefore: [card(3, { name: 'Nimbus Book 3' })] })],
    });
    const list = await screen.findByRole('list', { name: 'For you' });
    await waitFor(() => expect(list.textContent).toContain('Buy again'));
    expect(list.textContent).not.toContain('Nimbus Pad 11');
    expect(list.textContent).not.toContain('Offers for you');
  });

  it('every banner target opens the right page', () => {
    const id = PID(5);
    expect(bannerHref({ type: 'offer', id })).toBe(`#offer/${id}`);
    expect(bannerHref({ type: 'offers' })).toBe('#offers');
    expect(bannerHref({ type: 'brand', slug: 'nimbus' })).toBe('#products?brand=nimbus');
    expect(bannerHref({ type: 'category', code: 'CE' })).toBe('#products?category=CE');
    expect(bannerHref({ type: 'product', id })).toBe(`#product/${id}`);
    expect(bannerHref({ type: 'letter', id })).toBe(`#letter/${id}`);
    expect(bannerHref({ type: 'bundles' })).toBe('#products?has=bundle');
  });

  it('colours come from tokens only (Ruling 410)', () => {
    const css = readFileSync(join(__dirname, '../src/account/home-hero.css'), 'utf8');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|(?<!-)\bwhite\b(?!-)/i);
  });
});

void (null as unknown as QueuedUsageEvent);
