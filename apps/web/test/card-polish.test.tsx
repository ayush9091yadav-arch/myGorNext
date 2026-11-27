// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { card, catList, fakeApi, me, ok } from './helpers/fake-api';

// Ruling 422: the product card and the header, polished (synthetic products only).
const NOW = new Date('2026-11-24T06:00:00.000Z');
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
}
/** The product card's link (a list can also show the product in a row). */
const cardLink = async (name: RegExp) =>
  (await screen.findAllByRole('link', { name })).find((a) => a.querySelector('.pc-art'))!;
/** Enough cards for the grid (a short list shows as rows). */
const more = [3, 4, 5, 6, 7, 8, 9].map((n) => card(n));
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`));
  expect(m, `${sel} rule`).not.toBeNull();
  return m![1]!;
};

describe('Ruling 422: product cards line up and read cleanly (web)', () => {
  it('a model shows only before "@"; a card without a model keeps an empty model line', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([
          card(1, { model: 'MRD190D2CWDW@Y2310100060024' }),
          card(2, { model: null }),
          ...more,
        ]),
      ],
    });
    await open('#products?category=IT&group=laptops');
    const one = await cardLink(/Nimbus Book 1 /);
    expect(one.querySelector('.pc-sub')?.textContent).toBe('MRD190D2CWDW');
    expect(document.body.textContent).not.toContain('@Y231');
    const two = await cardLink(/Nimbus Book 2 /);
    const sub = two.querySelector('.pc-sub');
    expect(sub).not.toBeNull();
    expect(sub?.textContent).toBe('');
    expect(sub?.getAttribute('aria-hidden')).toBe('true');
  });

  // amended by Ruling 424: price and add-on sit together in the card's foot
  it('rows run name, model, then the foot (price, add-on); the full name is read out', async () => {
    const bundle = { addOns: [{ name: 'Sleeve', units: 1, category: 'IT' }] };
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1, { bundle }), ...more])] });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Nimbus Book 1 i5 16GB 512GB/);
    const order = [...link.children].map((c) => c.className.split(' ')[0]);
    expect(order).toEqual(['pc-art', 'pc-name', 'pc-sub', 'pc-foot']);
    const foot = link.querySelector('.pc-foot')!;
    expect([...foot.children].map((c) => c.className.split(' ')[0])).toEqual([
      'pc-price',
      'pc-with',
    ]);
    const name = link.querySelector('.pc-name')!;
    expect(name.getAttribute('title')).toBe('Nimbus Book 1 i5 16GB 512GB');
    expect(name.querySelector('.sr-only')?.textContent).toBe('Nimbus Book 1 i5 16GB 512GB');
    // one box a word, so no line breaks inside a word
    expect([...name.querySelectorAll('.pc-w')].map((w) => w.textContent)).toEqual([
      'Nimbus',
      'Book',
      '1',
      'i5',
      '16GB',
      '512GB',
    ]);
  });

  it('CSS: two-line title slot, a fixed model line, and the border round the whole card', () => {
    const css = read('catalogue/catalogue.css');
    expect(rule(css, '.pc-name')).toMatch(/min-height:\s*calc\(2 \* 19px\)/);
    expect(rule(css, '.pc-sub')).toMatch(/min-height:\s*16px/);
    expect(rule(css, '.pc-w')).toMatch(/display:\s*inline-block/);
    expect(css).toMatch(/\.pgrid \.pc,\s*\.prail \.pc \{[^}]*border:\s*1px solid/);
    expect(css).not.toMatch(/\.pgrid \.pc a,\s*\.prail \.pc a \{[^}]*border:/);
  });

  it('the card title leaves out the model code the model line shows; screen readers get the name', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([
          card(1, {
            name: 'Laptop Asus E1504FA-BQ2117WS (Intel Core 3)',
            model: 'E1504FA-BQ2117WS',
          }),
          ...more,
        ]),
      ],
    });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Laptop Asus E1504FA-BQ2117WS/);
    const name = link.querySelector('.pc-name')!;
    expect(name.querySelector('.pc-words')?.textContent).toBe('Laptop Asus (Intel Core 3)');
    expect(name.querySelector('.sr-only')?.textContent).toBe(
      'Laptop Asus E1504FA-BQ2117WS (Intel Core 3)',
    );
    expect(link.querySelector('.pc-sub')?.textContent).toBe('E1504FA-BQ2117WS');
  });

  it('a code never breaks at its hyphen; the add-on line ends at a word too', async () => {
    const bundle = {
      addOns: [{ name: 'Laptop Bag Asus (Bag Pack) VP5700', units: 1, category: 'IT' }],
    };
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([card(1, { name: 'Laptop HP 15-FD1652TU Silver', bundle }), ...more]),
      ],
    });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Laptop HP 15-FD1652TU Silver/);
    const pieces = [...link.querySelectorAll('.pc-name .pc-w')].map((w) => w.textContent);
    expect(pieces).toContain('15-FD1652TU');
    expect(pieces).not.toContain('15-');
    expect(link.querySelector('.pc-with .pc-words')).not.toBeNull();
  });

  it('CSS: "incl. GST" has its own line on a card, so long and short prices line up', () => {
    const css = read('catalogue/catalogue.css');
    expect(rule(css, '.pc .pc-gst')).toMatch(/display:\s*block/);
  });

  it('CSS: a card badge wraps at a word; the heart sits on the photo corner of a padded card', () => {
    const b = rule(read('catalogue/badges.css'), '.bdg-card .bdg');
    expect(b).toMatch(/white-space:\s*normal/);
    expect(b).not.toMatch(/ellipsis/);
    expect(read('catalogue/catalogue.css')).toMatch(
      /\.pgrid \.pc > \.wish-heart,\s*\.prail \.pc > \.wish-heart \{\s*top:\s*18px;\s*right:\s*18px;/,
    );
  });

  it('the Home hero cards end their one-line names at a word, without the model code', () => {
    const src = read('account/HomeHero.tsx');
    expect(src).toMatch(/text=\{cardTitle\(c\.product\.name, modelText\(c\.product\.model\)\)\}/);
    expect(src.match(/lines=\{1\}/g)).toHaveLength(2);
    expect(rule(read('account/home-hero.css'), '.hh-name')).not.toMatch(
      /text-overflow:\s*ellipsis/,
    );
  });

  // amended by the owner 27-11 (Amazon cart): Delete | Save for later | See more like this | Share
  it('cart: Delete, Save for later, See more like this and Share side by side', () => {
    const src = read('orders/CartPage.tsx');
    const i = src.indexOf('<span className="ct-links">');
    expect(i).toBeGreaterThan(-1);
    const at = (w: string) => src.indexOf(w, i);
    expect(at('Delete')).toBeLessThan(at('Save for later'));
    expect(at('Save for later')).toBeLessThan(at('See more like this'));
    expect(at('See more like this')).toBeLessThan(at('<ShareButton link'));
    expect(rule(read('orders/cart-v2.css'), '.ct-links')).toMatch(/display:\s*flex/);
  });

  it('CSS: a photo fills its box whatever the shape, so a 5:4 phone box never cuts it', () => {
    const css = read('catalogue/catalogue.css');
    expect(rule(css, '.ph-box')).toMatch(/position:\s*relative/);
    expect(rule(css, '.ph-box img')).toMatch(/position:\s*absolute;\s*inset:\s*0/);
  });

  // amended by Ruling 424: a Similar card's `why` is its spec line (whole specs, two lines)
  it("a Similar card's specs show as its spec line, never twice", () => {
    const src = read('catalogue/ProductCard.tsx');
    expect(src).toMatch(/const spec = \(why !== undefined \? why : p\.specLine\) \|\| null;/);
    expect(src).toMatch(/\{spec && <SpecLine line=\{spec\} \/>\}/);
    expect(src).not.toMatch(/pc-why/);
  });

  it('no app-wide tabular figures (Inter draws a digit-wide hyphen: "15 - 12 - 2026")', () => {
    const app = read('account/app.css');
    expect(rule(app, '.app')).not.toMatch(/tabular-nums/);
    expect(rule(app, '.dd-stage-on')).not.toMatch(/tabular-nums/);
    expect(rule(read('orders/orders.css'), '.ot-at')).not.toMatch(/tabular-nums/);
    expect(rule(read('catalogue/results.css'), '.rr-facts dd')).not.toMatch(/tabular-nums/);
  });
});

describe('Ruling 422: the header search hint is whole', () => {
  it('the full hint at 390px, the short one under 380px', async () => {
    vi.stubGlobal('innerWidth', 390);
    await open('#');
    expect(screen.getByRole('searchbox')).toHaveAttribute(
      'placeholder',
      'Search products, brands, models',
    );
    cleanup();
    vi.stubGlobal('innerWidth', 360);
    await open('#');
    expect(screen.getByRole('searchbox')).toHaveAttribute('placeholder', 'Search products, models');
  });

  it('from 768px to 1023px "Call GroNext" and "Account" are icons, so the field keeps its room', () => {
    const app = read('account/app.css');
    const m = app.match(/@media \(min-width: 768px\) and \(max-width: 1023px\) \{([\s\S]*?)\n\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/\.band-call-text,\s*\.acct-label \{[^}]*clip-path:\s*inset\(50%\)/);
  });
});
