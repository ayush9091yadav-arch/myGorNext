// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { card, catList, fakeApi, me, ok, plainCard } from './helpers/fake-api';

// Ruling 424: the shopping screens read like Amazon's (synthetic products only).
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
const cardLink = async (name: RegExp) =>
  (await screen.findAllByRole('link', { name })).find((a) => a.querySelector('.pc-art'))!;
const more = [3, 4, 5, 6, 7, 8, 9].map((n) => card(n));
const LAPTOPS = '/catalogue/products?category=IT&group=laptops';
const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const LAP = 'Laptop Nimbus NB-1 (Core i5 1334U/16Gb/512Gb Ssd/15.6" FHD/W11/Silver)';

describe('Ruling 424: the product card (web)', () => {
  it('shows the key-spec line under the model, whole specs, and the title up to "("', async () => {
    const line = 'Core i5 · 16 GB · 512 GB · 15.6"';
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([card(1, { name: LAP, model: 'NB-1', specLine: line }), ...more]),
      ],
    });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Laptop Nimbus NB-1/);
    const order = [...link.children].map((c) => c.className.split(' ')[0]);
    expect(order).toEqual(['pc-art', 'pc-name', 'pc-sub', 'pc-spec', 'pc-foot']);
    expect(link.querySelector('.pc-name .pc-words')?.textContent).toBe('Laptop Nimbus');
    // the whole name for screen readers and the tooltip
    expect(link.querySelector('.pc-name .sr-only')?.textContent).toBe(LAP);
    const spec = link.querySelector('.pc-spec')!;
    // one box a spec: a line never breaks inside "16 GB"
    expect([...spec.querySelectorAll('.pc-w')].map((w) => w.textContent)).toEqual([
      'Core i5',
      '16 GB',
      '512 GB',
      '15.6"',
    ]);
    expect(spec.querySelector('.sr-only')?.textContent).toBe(line);
  });

  it('no specs read (or an older API): no spec line and no gap; the title as before', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1, { name: LAP, model: 'NB-1' }), ...more])] });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Laptop Nimbus NB-1/);
    expect(link.querySelector('.pc-spec')).toBeNull();
    expect(link.querySelector('.pc-name .pc-words')?.textContent).toBe(
      'Laptop Nimbus (Core i5 1334U/16Gb/512Gb Ssd/15.6" FHD/W11/Silver)',
    );
  });

  it('the price: one figure "₹54,990⁰⁰" with "incl. GST" on the same line, in the foot', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1), ...more])] });
    await open('#products?category=IT&group=laptops');
    const link = await cardLink(/Nimbus Book 1 /);
    const price = link.querySelector('.pc-foot .pc-price')!;
    // Amazon-v2 (owner 27-11): the paise small and raised; it copies as "₹54,990.00"
    const fig = price.querySelector('.pf')!;
    expect(fig.textContent).toBe('₹54,990.00');
    expect(fig.querySelector('sup.pf-p')?.textContent).toBe('.00');
    expect(price.textContent).toBe('₹54,990.00 incl. GST');
    const css = read('catalogue/catalogue.css');
    expect(css).toMatch(/\.pf::first-letter \{[^}]*font-size:\s*0\.6em/);
    expect(css).toMatch(/\.pc \.pc-gst \{[^}]*display:\s*inline/);
  });

  it('a role without prices: no rupee figure and no "incl. GST" on any card', async () => {
    f.api({
      [`GET ${LAPTOPS}`]: [
        catList([1, 2, 3, 4, 5, 6, 7, 8].map((n) => plainCard(n, { specLine: 'Core i5 · 8 GB' }))),
      ],
    });
    await open('#products?category=IT&group=laptops', me({ role: 'viewer' }));
    await cardLink(/Nimbus Book 1 /);
    const grid = screen.getByRole('list', { name: /products|laptops/i });
    expect(grid.textContent).not.toMatch(/₹|incl\. GST/);
    expect(grid.querySelectorAll('.pc-spec')).toHaveLength(8);
  });
});

describe('Ruling 424: the results page on a phone (web)', () => {
  it('results are list rows; the brand store and rails keep cards', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1), ...more])] });
    await open('#products?category=IT&group=laptops');
    await cardLink(/Nimbus Book 1 /);
    const grid = document.querySelector('ul.pgrid')!;
    expect(grid.className).toContain('pgrid-rows');
    expect(grid.querySelectorAll('li.pc-row')).toHaveLength(8);
    const css = read('catalogue/catalogue.css');
    expect(css).toMatch(/\.pc-row \.pc-art \{[^}]*width:\s*140px/);
    expect(read('catalogue/BrandStore.tsx')).not.toMatch(/pgrid-rows/);
  });

  it('one control row: Filters, a Sort pill, quick filters and brands; sticky under the band', async () => {
    f.api({ [`GET ${LAPTOPS}`]: [catList([card(1), ...more])] });
    await open('#products?category=IT&group=laptops');
    await cardLink(/Nimbus Book 1 /);
    const ctl = document.querySelector('.plist-ctl') as HTMLElement;
    expect(ctl).not.toBeNull();
    expect(within(ctl).getByRole('button', { name: /^Filters/ })).toBeInTheDocument();
    // shown on a phone only (CSS), so looked up directly
    const pill = ctl.querySelector('.sort-pill select[aria-label="Sort by"]');
    expect(pill?.querySelectorAll('option').length).toBeGreaterThan(1);
    expect(ctl.style.getPropertyValue('--pl-top')).toMatch(/px$/);
    const css = read('catalogue/results.css');
    expect(css).toMatch(/\.plist-ctl \{[^}]*position:\s*sticky[^}]*top:\s*var\(--pl-top/);
    expect(css).toMatch(/\.plist \.plist-head > \.sort \{\s*display:\s*none/);
  });
});

describe('Ruling 424: the Home shortcut row is one look (web)', () => {
  it('Ruling 433 (point 80): every shortcut is an icon, Buy again the repeat arrows', async () => {
    const { shortcutPhotos } = await import('../src/account/HomeHero');
    expect(shortcutPhotos()).toEqual({ bought: null, wishlist: null });
    expect(read('account/HomeHero.tsx')).toMatch(/bought: 'repeat',/);
  });
  it('one neutral circle (no amber icon circle); Shop by brand is brand-neutral (its icon)', () => {
    const css = read('account/home-hero.css');
    expect(css).not.toMatch(/\.hh-circle\.is-icon/);
    const src = read('account/HomeHero.tsx');
    expect(src).toMatch(/brands: 'brands',/);
    expect(src).not.toMatch(/BrandsMark|SHORTCUT_BRAND_LOGOS/);
    // the shortcut row draws no logo (a brand's own banner may: Ruling 427)
    const row = src.slice(
      src.indexOf('export function ShortcutRow'),
      src.indexOf('export function BannerCarousel'),
    );
    expect(row).not.toMatch(/BrandLogo/);
    expect(src).not.toMatch(/is-icon/);
  });
});

describe("Ruling 424: Fable's review fixes (web)", () => {
  const css = (p: string) => readFileSync(join(__dirname, '../src', p), 'utf8');
  it('a long model keeps its size and wraps (no shrink, no "…"); no model, no line', async () => {
    f.api({
      'GET /catalogue/products?q=nimbus': [
        catList([card(1, { model: 'V501MV-03100U012WS' }), card(2, { model: null })]),
      ],
    });
    await open('#products?q=nimbus');
    const subs = await screen.findAllByText('V501MV-03100U012WS');
    expect(subs[0]!.style.fontSize).toBe('');
    const tail = css('catalogue/catalogue.css').split("Fable's review): no reserved lines")[1]!;
    expect(tail).toMatch(/\.pc-sub \{[^}]*-webkit-line-clamp: 2;[^}]*white-space: normal;/);
    expect(tail).toMatch(/\.pc-name,\s*\.pc-row \.pc-name \{\s*min-height: 0;/);
    expect(tail).toMatch(/\.pc-sub:empty \{\s*display: none;/);
  });
  it('brand tile logos are centred in their tile, not pinned to its corner', () => {
    expect(css('catalogue/catalogue.css')).toMatch(
      /\.ph-box\.cg-logo > img\.blogo \{\s*position: static;\s*inset: auto;/,
    );
  });
  it('Frequently bought together: line prices text-sized, the total 18px', () => {
    const c = css('catalogue/catalogue.css');
    expect(c).toMatch(/\.fbt-text \.pc-price \.pf \{\s*font-size: 14px;/);
    expect(c).toMatch(/\.fbt-total b \{\s*font-size: 18px;/);
  });
  // amended by the owner 27-11 (Amazon cart): "Subtotal (N items): ₹X" on one clean line, never
  // a broken wrap; "incl. GST" a small second line
  it('the cart total: the subtotal on one line, "incl. GST" a small line under it', () => {
    const src = css('orders/CartPage.tsx');
    expect(src).not.toMatch(/Incl\. GST\./);
    expect(src).toMatch(/<p className="ct-sum-gst">incl\. GST<\/p>/);
    const v2 = css('orders/cart-v2.css');
    expect(v2).toMatch(/\.ct-sum-label,\s*\.ct-sum-fig \{\s*white-space: nowrap;/);
  });
});
