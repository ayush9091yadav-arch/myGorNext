// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
const featured = (n: number, c: (n: number) => object) => ({
  ...c(n),
  title: `HP 15-FD06${n}TU`,
  specLine: 'Core i3 · 8 GB · 512 GB SSD · 15.6"',
});
const section = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  kind: 'category',
  title: 'Laptops',
  tagline: '24 models · 8 to 24 GB RAM',
  line: null,
  color: '#024AD8',
  image: null,
  photos: [{ id: PH(1) }],
  groups: ['laptop'],
  products: [],
  total: 24,
  target: { type: 'groups', slugs: ['laptop'] },
  ...over,
});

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
      bestsellers: [],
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
          {
            id: 'made-aio',
            headline: 'HP all-in-ones',
            sub: null,
            image: null,
            photos: [{ id: PH(2) }],
            target: { type: 'groups', slugs: ['aio'] },
          },
        ],
        sections: [
          section('cat-laptop', { products: [1, 2, 3].map((n) => featured(n, c)) }),
          section('gaming', {
            kind: 'gaming',
            title: 'Gaming',
            color: '#8F3FE8',
            target: { type: 'gaming' },
            total: 6,
          }),
          section('line-hp-victus', {
            kind: 'line',
            title: 'HP Victus',
            line: 'hp-victus',
            color: '#101010',
            target: { type: 'line', query: 'victus' },
            total: 5,
          }),
          section('cat-aio', {
            title: 'All-in-ones',
            groups: ['aio'],
            total: 6,
            target: { type: 'groups', slugs: ['aio'] },
          }),
          // review P1 point 33: a group of fewer than 4 models gets no band
          section('cat-tablet', {
            title: 'Tablets',
            groups: ['laptop'],
            total: 3,
            target: { type: 'groups', slugs: ['laptop'] },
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
  return userEvent.setup();
}

/** Review P1 point 34: the carousel and the bands are behind "About HP's range". */
async function openRange(m: Me) {
  const user = await open(m);
  await user.click(await screen.findByRole('button', { name: "About HP's range" }));
}

describe('the brand store showcase (Ruling 423)', () => {
  it('opens with "Welcome to HP", the official logo and the real count line', async () => {
    await open(as('owner'));
    const head = screen.getByRole('heading', { level: 1 }).closest('header')!;
    const logo = within(head).getByRole('img', { name: 'HP logo' });
    expect(logo.getAttribute('src')).toMatch(/\/catalogue\/brand-art\/logo-hp\.svg$/);
    // Fable 24-11: one subtitle at every width (the tabs name the groups)
    expect(within(head).getByText('30 products · 2 categories')).toBeInTheDocument();
    expect(within(head).queryByText(/Laptop, AIO/)).toBeNull();
    expect(document.title).toBe('HP | myGroNext');
  });

  it("Ruling 429: the header is a stage with one of the brand's own key visuals, the logo on a chip, a brand rule under the tabs", async () => {
    await open(as('owner'));
    const head = screen.getByRole('heading', { level: 1 }).closest('header')!;
    expect(head.style.getPropertyValue('--bsw-glow')).toBe('#0096D6');
    const pic = head.querySelector('.bsw-art img')!;
    expect(pic.getAttribute('alt')).toBe('');
    expect(pic.getAttribute('src')).toMatch(/\/catalogue\/brand-art\/hp-[a-z0-9-]+-1600\.jpg$/);
    expect(head.querySelector('.bsw-art')).toHaveAttribute('aria-hidden', 'true');
    expect(head.querySelector('.bsw-logo img')).not.toBeNull();
    const bar = screen.getByRole('navigation', { name: 'HP store menu' });
    expect(bar).toHaveClass('has-rule');
    expect(bar.style.getPropertyValue('--bs-rule')).toBe('#024AD8');
  });

  it('review P1 point 34: the grid first; the carousel and bands only behind "About HP\'s range"', async () => {
    await open(as('owner'));
    await screen.findByRole('heading', { name: /All products/ });
    expect(screen.queryByRole('region', { name: 'HP highlights' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Laptops' })).toBeNull();
    const about = screen.getByRole('button', { name: "About HP's range" });
    expect(about).toHaveAttribute('aria-expanded', 'false');
    // the row sits under the grid
    const grid = screen.getByRole('heading', { name: /All products/ });
    expect(grid.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('review P1 points 32, 33: bands on white with a 4 px brand edge, only for 4+ models', async () => {
    await openRange(as('owner'));
    const laptops = screen.getByRole('region', { name: 'Laptops' });
    expect(laptops.style.getPropertyValue('--bsc-edge')).toBe('#024AD8');
    expect(laptops.style.getPropertyValue('--bsc-block')).toBe('');
    expect(laptops.style.getPropertyValue('--bsc-band')).toBe('');
    // no tint behind a product photo
    expect(document.querySelector('.bsc-made[style]')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Tablets' })).toBeNull();
    expect(screen.getByRole('region', { name: 'All-in-ones' })).toBeInTheDocument();
  });

  it('the hero carousel: the brand art, our words only on art without its own, "See products"', async () => {
    await openRange(as('owner'));
    const hero = screen.getByRole('region', { name: 'HP highlights' });
    const links = within(hero).getAllByRole('link', { hidden: true });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#products?group=laptop&brand=hp',
      '#products?group=aio&brand=hp',
    ]);
    expect(links[0]).toHaveAccessibleName('HP laptops: see products');
    const img = within(hero).getByRole('img', { name: art.alt });
    expect(img.getAttribute('src')).toMatch(/hp-hero-1-1600\.jpg$/);
    expect(hero.querySelector('source')?.getAttribute('type')).toBe('image/webp');
    expect(within(hero).getAllByText('See products')).toHaveLength(2);
    expect(within(hero).getByRole('button', { name: 'Slide 1 of 2' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('bands: the name, a plain tagline, the yellow "Shop now" and featured cards', async () => {
    await openRange(as('owner'));
    const laptops = screen.getByRole('region', { name: 'Laptops' });
    expect(within(laptops).getByText('24 models · 8 to 24 GB RAM')).toBeInTheDocument();
    expect(within(laptops).getByRole('link', { name: 'Shop now: Laptops' })).toHaveAttribute(
      'href',
      '#products?group=laptop&brand=hp',
    );
    const cards = within(within(laptops).getByRole('list', { name: 'Laptops: featured' }));
    // all three are sent; a phone (jsdom has no width) shows two
    expect(cards.getAllByRole('listitem', { hidden: true })).toHaveLength(3);
    expect(cards.getAllByRole('listitem')).toHaveLength(2);
    expect(cards.getByText('HP 15-FD061TU')).toBeInTheDocument();
    expect(cards.getAllByText('Core i3 · 8 GB · 512 GB SSD · 15.6"')).toHaveLength(3);
    expect(cards.getAllByText('₹54,990')).toHaveLength(3);
    expect(within(laptops).getByRole('link', { name: /See all 24/ })).toBeInTheDocument();
    // Gaming opens the brand's gaming list (the specs, not the word); the line strip its line
    expect(
      within(screen.getByRole('region', { name: 'Gaming' })).getByRole('link', {
        name: 'Shop now: Gaming',
      }),
    ).toHaveAttribute('href', '#products?q=gaming&brand=hp');
    expect(
      within(screen.getByRole('region', { name: 'HP Victus' })).getByRole('link', {
        name: 'Shop now: HP Victus',
      }),
    ).toHaveAttribute('href', '#products?q=victus&brand=hp');
  });

  it('a role without prices sees no figure on the featured cards', async () => {
    await openRange(as('viewer'));
    const laptops = screen.getByRole('region', { name: 'Laptops' });
    expect(within(laptops).queryByText('₹54,990')).toBeNull();
    expect(within(laptops).queryByRole('button', { name: /Add .* to cart/ })).toBeNull();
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
