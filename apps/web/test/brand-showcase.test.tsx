// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { OfferCard as OfferCardSchema, type Me, type Role } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { usage } from '../src/usage';
import { OfferCard } from '../src/catalogue/OfferCard';
import {
  CAT_AS_OF,
  FIRM_A,
  PH,
  card,
  catList,
  fakeApi,
  me,
  offerCard,
  ok,
  plainCard,
} from './helpers/fake-api';

/* Ruling 423: the brand store's showcase on the web (Welcome header, hero, colour banners, line
   strips, featured cards) and brand logos elsewhere. Synthetic products and figures; the brand is
   HP because the showcase is keyed by the brand kit. */

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T06:00:00.000Z'));
  f = fakeApi();
  usage.wipe();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

const as = (role: Role): Me => me({ role, firms: [{ ...FIRM_A, role }] });

const art = {
  wide: '/catalogue/brand-art/hp-hero-1-1600.webp',
  narrow: '/catalogue/brand-art/hp-hero-1-800.webp',
  wideJpg: '/catalogue/brand-art/hp-hero-1-1600.jpg',
  narrowJpg: '/catalogue/brand-art/hp-hero-1-800.jpg',
  w: 1600,
  h: 900,
  focal: 'center',
  hasText: false,
  textSide: null,
  alt: 'Two people sharing an HP laptop at a seaside table',
};
const section = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: 'category',
  title: 'Laptops',
  tagline: '24 models · 8 to 24 GB RAM',
  line: null,
  color: '#024AD8',
  image: art,
  photos: [{ id: PH(1) }],
  groups: ['laptop'],
  products: [],
  total: 24,
  target: { type: 'groups', slugs: ['laptop'] },
  ...over,
});

/* The API still sends the brand art (slides and bands) for older apps; Ruling 440 shows none. */
const hpStore = (priced = true) => {
  const c = priced ? card : plainCard;
  return ok({
    data: {
      brand: { slug: 'hp', name: 'HP', code: 'B0028' },
      categories: ['IT'],
      total: 30,
      groups: [
        { slug: 'laptop', name: 'Laptop', count: 24, photo: { id: PH(1) } },
        { slug: 'aio', name: 'AIO', count: 6, photo: { id: PH(2) } },
      ],
      banner: { photo: null },
      offers: [],
      bestsellers: [1, 2, 3].map((n) => c(n, { isBestseller: true })),
      newLaunches: [],
      bundles: [],
      showcase: {
        kit: 'hp',
        logo: null,
        slides: [
          {
            id: 'art-1',
            headline: 'HP laptops',
            sub: '24 models · 8 to 24 GB RAM',
            image: art,
            photos: [],
            target: { type: 'groups', slugs: ['laptop'] },
          },
        ],
        sections: [
          section('cat-laptop'),
          section('line-hp-victus', {
            kind: 'line',
            title: 'HP Victus',
            line: 'hp-victus',
            color: '#101010',
            target: { type: 'line', query: 'victus' },
            total: 5,
          }),
        ],
      },
    },
    asOf: CAT_AS_OF,
  });
};

async function open(m: Me) {
  window.history.replaceState(null, '', '/#brand/hp');
  f.api({
    'GET /me': [ok(m)],
    'GET /catalogue/brands/hp': [hpStore(m.role === 'owner' || m.role === 'purchaser')],
    'GET /catalogue/products?brand=hp&sort=newest': [catList([card(9)])],
    'GET /letters': [
      ok({ data: { letters: [], unread: 0, kinds: [], brands: [] }, asOf: CAT_AS_OF }),
    ],
  });
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'Welcome to HP' });
  await screen.findByRole('heading', { name: /All products/ });
}

describe("the brand store header, as Amazon's (Ruling 440, amended by Amazon-v2 27-11)", () => {
  it("Amazon-v2 (owner 27-11): 'Welcome to HP' with the official logo, the brand's colour, the real count and See products", async () => {
    await open(as('owner'));
    const head = screen.getByRole('heading', { level: 1 }).closest('header')!;
    expect(head).toHaveClass('sf-welcome');
    const logo = head.querySelector('img')!;
    expect(logo.getAttribute('src')).toMatch(/\/catalogue\/brand-art\/logo-hp\.svg$/);
    expect(document.title).toBe('HP | myGroNext');
    // the colour is HP's own (its kit), on the whole store
    const store = head.closest('section')!;
    expect(store.style.getPropertyValue('--bs-band')).toBe('#024AD8');
    // the big picture: no demo pictures in a test run, so the brand's bundled art slide (v3,
    // Ruling 423) or the real catalogue photos, the real count line and "See products"
    const hero = store.querySelector('.sf-hero')!;
    expect(within(hero as HTMLElement).getByText('30 products · 2 categories')).toBeInTheDocument();
    expect(
      within(hero as HTMLElement).getByRole('button', { name: 'See products' }),
    ).toBeInTheDocument();
    for (const i of hero.querySelectorAll('img'))
      expect(i.getAttribute('src')).toMatch(/\/catalogue\/(photos|brand-art)\/[^/]+$/);
  });

  it('no made-up words: no slogan, no "About" range, no stock or rating', async () => {
    await open(as('owner'));
    expect(screen.queryByRole('button', { name: "About HP's range" })).toBeNull();
    expect(screen.queryByText(/seaside/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/left in stock|ratings?\b|Follow/);
    // the tabs bar is plain white: no brand-colour stripe
    const bar = screen.getByRole('navigation', { name: 'HP store menu' });
    expect(bar.style.getPropertyValue('--bs-rule')).toBe('');
  });

  it("Amazon-v2: Shop by range as Amazon's category banners: the range's colour, its real line, Shop Now, its products as rows", async () => {
    await open(as('owner'));
    const sec = screen
      .getByRole('heading', { name: 'Shop by range', level: 2 })
      .closest('section')!;
    const victus = within(sec).getByRole('article', { name: 'HP Victus' });
    expect(victus.style.getPropertyValue('--rc')).toBe('#101010');
    // a black range gets white words (black on black would not read)
    expect(victus).toHaveClass('is-dark');
    expect(within(victus).getByText('24 models · 8 to 24 GB RAM')).toBeInTheDocument();
    expect(within(victus).getByText('Shop Now')).toBeInTheDocument();
    expect(within(victus).getByRole('link', { name: 'Shop HP Victus' }).getAttribute('href')).toBe(
      '#products?q=victus&brand=hp',
    );
    // without the demo's pictures, the banner shows real catalogue photos
    for (const i of sec.querySelectorAll('img'))
      expect(i.getAttribute('src')).toMatch(/\/catalogue\/photos\//);
  });

  it("without the demo's pictures, the store's photos are catalogue photos and bundled art only", async () => {
    await open(as('owner'));
    const srcs = [...document.querySelectorAll('.bs img')].map((i) => i.getAttribute('src') ?? '');
    expect(srcs.length).toBeGreaterThan(3);
    for (const src of srcs) expect(src).toMatch(/\/catalogue\/(photos\/|brand-art\/)/);
  });
});

describe('brand logos outside the store (Ruling 423)', () => {
  it('a brand offer card shows the brand logo in place of its name, and still says the name', () => {
    render(
      <ul>
        <OfferCard o={OfferCardSchema.parse(offerCard(1, { brand: { slug: 'hp', name: 'HP' } }))} />
        <OfferCard o={OfferCardSchema.parse(offerCard(2))} />
      </ul>,
    );
    const [hp, nimbus] = screen.getAllByRole('listitem');
    const logo = hp!.querySelector('img')!;
    expect(logo.getAttribute('src')).toMatch(/logo-hp\.svg$/);
    expect(logo.getAttribute('alt')).toBe('');
    expect(within(hp!).getByText('HP')).toHaveClass('sr-only');
    // a brand without a logo keeps its name
    expect(nimbus!.querySelector('img')).toBeNull();
    // (review P1 point 43: the headline's words are boxes of their own, so look at the label)
    const name = nimbus!.querySelector('.oc-brand');
    expect(name).toHaveTextContent(/^Nimbus$/);
    expect(name).toBeVisible();
  });
});
