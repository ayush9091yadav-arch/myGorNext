// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import {
  HOME_HERO_PATH,
  type HomeBanner,
  type ProductCard,
  type QueuedUsageEvent,
  slideTone,
} from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { bannerHref, HeroCards, HeroCardsLoading } from '../src/account/HomeHero';
import { clearAccountCache, queryCache } from '../src/account/useAccountQuery';
import { usage } from '../src/usage';
import { card, catHome, fakeApi, me, PH, PID, ok } from './helpers/fake-api';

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

async function open(m = me(), extra: Record<string, ReturnType<typeof ok>[]> = {}) {
  window.history.replaceState(null, '', '/');
  // Let any hashchange queued by an earlier test fire before the App mounts.
  await new Promise((r) => setTimeout(r, 0));
  f.api({ 'GET /me': [ok(m)], 'GET /catalogue/home': [catHome()], ...extra });
  render(<App />);
  await screen.findByRole('banner');
}

describe('rich Home (Ruling 419, web)', () => {
  it('Home preview (11-12-2026): under the hero, straight to shopping: no shortcut row, no summary cards; the nav keeps every place', async () => {
    await open(me(), {
      [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(1), banner(2)], card(7))],
      'GET /catalogue/home': [catHome({ boughtBefore: [card(3, { name: 'Nimbus Book 3' })] })],
    });
    await screen.findByRole('region', { name: 'Highlights' });
    expect(screen.queryByRole('navigation', { name: 'Shortcuts' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'For you' })).toBeNull();
    expect(document.querySelector('.hh-cards, .hh-shortcuts:not(.hh-quick)')).toBeNull();
    // Android review (owner 11-12-2026): the compact quick links are back, "Total Receivable"
    const quick = screen.getByRole('navigation', { name: 'Quick links' });
    expect(within(quick).getAllByRole('link').map((a) => a.textContent)).toContain(
      'Total Receivable',
    );
    expect(quick.textContent).not.toMatch(/Outstanding/);
    expect(document.body.textContent).not.toMatch(/Outstanding due/);
    // every place the row and the cards opened is a link of the page's chrome (Orders and the
    // Wish List under You)
    for (const href of ['#outstanding', '#documents', '#bought', '#account'])
      expect(document.querySelector(`a[href="${href}"]`)).not.toBeNull();
  });

  it('banners: a carousel of links, no dots; never a price; views and clicks recorded', async () => {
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
    // owner 27-11-2026: no dots and no arrows (swipe and auto-advance only)
    expect(within(region).queryAllByRole('button', { name: /^Slide \d of 3$/ })).toHaveLength(0);
    const called = (kind: string, id: string) =>
      sent.mock.calls.some((c) => c[0] === kind && c[1] === id);
    await waitFor(() => expect(called('banner_view', 'offer-nimbus')).toBe(true));
    // The link would navigate (and its hashchange land in the next test): stop it.
    const a = slides[0]!;
    a.addEventListener('click', (e) => e.preventDefault(), { once: true });
    a.click();
    expect(called('banner_click', 'offer-nimbus')).toBe(true);
  });

  it('Home preview (11-12-2026): brand creatives: a deep brand ground, the cut-out, the amount leading; no price', async () => {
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
            cta: 'See all 3',
            products: [prod(1, 1600, 1200), prod(2, 1600, 1100), prod(3, 1600, 1000)],
          }),
          banner(3, {
            id: 'type-laptop',
            headline: 'Front-loaders for your counter',
            sub: '28 models · 3 brands',
            open: { type: 'group', slug: 'refrigerator' },
            products: [prod(4, 700, 1600)],
          }),
          banner(1, {
            id: 'offer-all',
            headline: '₹5,000 off laptops for your customers',
            target: { type: 'offers' },
          }),
        ]),
      ],
    });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const [n, c, o] = within(region).getAllByRole('listitem') as HTMLElement[];
    // no brand: the GroNext navy taken towards ink; a cut-out stands off the edge (one picture)
    expect(n).toHaveClass('look-cutout');
    expect(n!.style.getPropertyValue('--hh-deep')).toBe(slideTone({ kit: null, brand: null }).deep);
    const imgs = [...n!.querySelectorAll<HTMLImageElement>('.hh-cutout img')];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute('src')).toMatch(/\/catalogue\/hero-art\/I1\?v=00ff&w=\d+$/);
    expect(imgs[0]!.getAttribute('alt')).toBe('');
    // the words: headline, one fact line, a small link that says where it goes
    expect(n!.querySelector('.hh-head')?.textContent).toBe('New launches');
    expect(n!.querySelector('.hh-link')?.textContent).toBe('See all 3 ›');
    expect(within(n!).getByRole('link').getAttribute('aria-label')).toBe(
      'New launches. 3 added in the last 60 days. Slide 1 of 3.',
    );
    // a hyphenated word never breaks; a type's slide opens its list
    expect(c!.querySelector('.hh-head')?.textContent).toBe('Front\u2011loaders for your counter');
    expect(within(c!).getByRole('link').getAttribute('href')).toBe('#products?group=refrigerator');
    // an amount in the headline leads the slide; the brand's logo on its plate
    expect(o!.querySelector('.hh-amount')?.textContent).toBe('₹5,000 off');
    expect(o!.querySelector('.hh-rest')?.textContent).toBe('laptops for your customers');
    expect(o!.style.getPropertyValue('--hh-deep')).toBe(
      slideTone({ kit: null, brand: 'Nimbus' }).deep,
    );
    // never a price, never the old light stage or its button
    expect(region.textContent).not.toMatch(/buy for/i);
    expect(region.querySelector('.hh-cta, .hh-plate, .hh-floor, [class*="st-"]')).toBeNull();
    // the pager under the slides (the open one a long pill)
    expect(region.querySelectorAll('.hh2-dot')).toHaveLength(3);
    expect(region.querySelector('.hh2-dot.is-on')).not.toBeNull();
  });

  it('Fable check 2: while the cards load, the row holds four grey cards', () => {
    const { container } = render(<HeroCardsLoading />);
    const row = container.querySelector('ul.hh-cards');
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row?.querySelectorAll(':scope > li .hh-card-skel')).toHaveLength(4);
  });

  it('an answer without products or art keeps its one photo, on the brand ground', async () => {
    await open(me(), { [`GET ${HOME_HERO_PATH}`]: [heroReply([banner(2)])] });
    const region = await screen.findByRole('region', { name: 'Highlights' });
    const slide = within(region).getByRole('listitem');
    expect(slide).toHaveClass('look-plain');
    expect(slide.querySelector('.hh-plainpic img')).not.toBeNull();
    // one slide: no dots, no arrows
    expect(region.querySelector('.hh2-dots')).toBeNull();
    expect(within(region).queryAllByRole('button')).toHaveLength(0);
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

describe('Home rows and the new-login card (owner 11-12-2026)', () => {
  const read = (f: string) => readFileSync(join(__dirname, '../src', f), 'utf8');
  it('every sideways row runs inside its section with whole cards and a clean peek', () => {
    const css = read('account/home-hero.css');
    expect(css).toMatch(
      /\.page\.home \.prail,\s*\.page\.home \.sch-mini-row \{[^}]*margin: 0 calc\(-1 \* var\(--row-in\)\)/,
    );
    expect(css).toMatch(/--row-peek: 24px/);
    // the product photo straight on the white section; no card inside the section on a computer
    expect(css).toMatch(/\.page\.home \.prail \.ph-box \{\s*background: var\(--card-bg\)/);
    expect(css).toMatch(/-webkit-line-clamp: 2/);
  });
  it('the new-login card is white with a hairline; log out is the red outline, no cream', () => {
    const css = read('account/app.css');
    const block = css.slice(css.indexOf('/* new-login banner'), css.indexOf('.boot {'));
    expect(block).not.toMatch(/#fff8e3|#f0d58a|--btn-primary|--link\b/);
    expect(block).toMatch(
      /\.new-login-out \{\s*border-color: var\(--red-700\);\s*color: var\(--red-700\)/,
    );
  });
});
