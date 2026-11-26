// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import {
  HOME_HERO_PATH,
  type HomeBanner,
  type ProductCard,
  type QueuedUsageEvent,
} from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { bannerHref, HeroCards, HeroCardsLoading } from '../src/account/HomeHero';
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
    // Ruling 445: Bundles only while the server shows bundles
    const on = me();
    await open(me({ features: { ...on.features, bundles: true } }), {
      [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(1)], card(7))],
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

  it('no Bundles shortcut while the server shows no bundles (Ruling 445: off by default)', async () => {
    await open(me(), { [`GET ${HOME_HERO_PATH}`]: [heroReply([])] });
    const nav = await screen.findByRole('navigation', { name: 'Shortcuts' });
    await until(() => nav.querySelectorAll('a')[6]);
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([
      'Buy again',
      'Outstanding',
      'Letters',
      'New launches',
      'Wish List',
      'Brands',
      'Customer offers',
    ]);
    expect(nav.innerHTML).not.toMatch(/bundle/i);
  });

  it('a Viewer has no Letters; Orders only while ordering is on for an order role', async () => {
    await open(me({ role: 'viewer' }), { [`GET ${HOME_HERO_PATH}`]: [heroReply([])] });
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
      [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(1), banner(2), banner(3)])],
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
    expect(within(region).getAllByRole('button', { name: /^Slide \d of 3$/ })).toHaveLength(3);
    const called = (kind: string, id: string) =>
      sent.mock.calls.some((c) => c[0] === kind && c[1] === id);
    await waitFor(() => expect(called('banner_view', 'offer-nimbus')).toBe(true));
    // The link would navigate (and its hashchange land in the next test): stop it.
    const a = slides[0]!;
    a.addEventListener('click', (e) => e.preventDefault(), { once: true });
    a.click();
    expect(called('banner_click', 'offer-nimbus')).toBe(true);
  });

  it('Ruling 433 (option A): products stand on a light stage; quiet words; no dark stage, no price', async () => {
    const prod = (n: number, w: number, h: number) => ({
      id: PID(60 + n),
      code: `I${n}`,
      brand: n % 2 ? 'Nimbus' : 'Orbita',
      name: `Synthetic product ${n}`,
      image: `/catalogue/hero-art/I${n}?v=00ff`,
      width: w,
      height: h,
    });
    await open(me(), {
      [`GET ${HOME_HERO_PATH}`]: [
        heroReply([
          banner(2, {
            eyebrow: 'Just added',
            stage: 'new',
            cta: 'See all 3',
            products: [prod(1, 1600, 1200), prod(2, 1600, 1100), prod(3, 1600, 1000)],
          }),
          banner(3, {
            id: 'type-laptop',
            headline: 'Refrigerators for your counter',
            eyebrow: 'For your counter',
            sub: '28 models · 3 brands',
            stage: 'home',
            cta: 'Shop refrigerators',
            open: { type: 'group', slug: 'refrigerator' },
            products: [prod(4, 700, 1600), prod(5, 600, 1500)],
          }),
          banner(1, {
            id: 'offer-all',
            headline: 'Offers for your customers',
            eyebrow: 'Customer offers',
            stage: 'offers',
            cta: 'See offers',
            brand: null,
            target: { type: 'offers' },
            products: [prod(6, 1600, 1000), prod(7, 1600, 1000)],
          }),
        ]),
      ],
    });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const [n, c, o] = within(region).getAllByRole('listitem') as HTMLElement[];
    // the light stage from the shared colours; the eyebrow in its colour
    expect(n).toHaveClass('st-new');
    expect(n!.style.getPropertyValue('--st-from')).toBe('#D6F1EA');
    expect(n!.style.getPropertyValue('--st-eyebrow')).toBe('#067D62');
    // the phone draws three at most, each its own picture at a width that covers it
    const imgs = [...n!.querySelectorAll<HTMLImageElement>('.hh-cut')];
    expect(imgs).toHaveLength(3);
    expect(imgs[0]!.getAttribute('src')).toMatch(/\/catalogue\/hero-art\/I1\?v=00ff&w=(320|640)$/);
    expect(imgs.every((i) => i.getAttribute('alt') === '')).toBe(true);
    expect(n!.querySelectorAll('.hh-floor')).toHaveLength(3);
    // the words: eyebrow, headline, one fact line, the button that says where it goes
    expect(n!.querySelector('.hh-cta')?.textContent).toBe('See all 3');
    const link = within(n!).getByRole('link');
    expect(link.getAttribute('aria-label')).toBe(
      'New launches. 3 added in the last 60 days. Slide 1 of 3.',
    );
    // a long headline steps down on a phone; a type's slide opens its list
    expect(c!.querySelector('.hh-head')).toHaveClass('is-long');
    expect(within(c!).getByRole('link').getAttribute('href')).toBe('#products?group=refrigerator');
    // customer offers: the quiet white button, never a price or a brand stage
    expect(o!.querySelector('.hh-cta')).toHaveClass('is-quiet');
    expect(o!.querySelector('.hh-plate')).toBeNull();
    expect(region.textContent).not.toMatch(/₹|buy for/i);
    expect(region.querySelector('.hh-art, .hh-chip, .is-lit, .is-art')).toBeNull();
    // Fable check 2: the arrows sit on the dots' line, either side of the dots
    const line = region.querySelector('.hh-dots');
    const kids = [...(line?.children ?? [])].map((b) => b.getAttribute('aria-label'));
    expect(kids[0]).toBe('Previous slide');
    expect(kids.at(-1)).toBe('Next slide');
    expect(kids.slice(1, -1)).toEqual(['Slide 1 of 3', 'Slide 2 of 3', 'Slide 3 of 3']);
  });

  it('Fable check 2: while the cards load, the row holds four grey cards', () => {
    const { container } = render(<HeroCardsLoading />);
    const row = container.querySelector('ul.hh-cards');
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row?.querySelectorAll(':scope > li .hh-card-skel')).toHaveLength(4);
  });

  it('an answer without products keeps its one photo on a white plate, on a light stage', async () => {
    await open(me(), { [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(2)])] });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const slide = within(region).getByRole('listitem');
    expect(slide).toHaveClass('st-new');
    expect(slide.querySelector('.hh-plate img')).not.toBeNull();
    // one slide: no dots, no arrows
    expect(within(region).queryAllByRole('button')).toHaveLength(0);
  });

  it('cards over the banner: buy it again, outstanding due, wish list; no offers card; each only with data', async () => {
    await open(me(), {
      [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(1)], card(7, { name: 'Nimbus Pad 11' }))],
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
    const list = await until(() => document.querySelector('ul.hh-cards[aria-label="For you"]'));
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
      [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(1)], plainCard(7, { name: 'Nimbus Pad 11' }))],
      'GET /catalogue/home': [catHome({ boughtBefore: [card(3, { name: 'Nimbus Book 3' })] })],
    });
    const list = await screen.findByRole('list', { name: 'For you' });
    await waitFor(() => expect(list.textContent).toContain('Buy again'));
    expect(list.textContent).not.toContain('Nimbus Pad 11');
    expect(list.textContent).not.toContain('Offers for you');
  });

  it('Ruling 433 (point 76): Buy again as four photos with labels; Your orders with its items', () => {
    const four = [1, 2, 3, 4].map(
      (n) => ({ ...card(n), isBestseller: false, isBack: false, specLine: null }) as ProductCard,
    );
    render(
      <HeroCards
        cards={[
          { key: 'buyAgain', title: 'Buy again', product: four[0]!, grid: four },
          {
            key: 'orders',
            title: 'Your orders',
            waiting: 1,
            photos: [{ id: PH(1) }, { id: PH(2) }],
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'For you' });
    expect(list.querySelectorAll('.hh-grid-cell')).toHaveLength(4);
    expect(list.querySelectorAll('.hh-grid-name')).toHaveLength(4);
    expect(list.querySelectorAll('.hh-row .hh-row-ph')).toHaveLength(2);
    expect(list.textContent).not.toMatch(/₹/);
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
