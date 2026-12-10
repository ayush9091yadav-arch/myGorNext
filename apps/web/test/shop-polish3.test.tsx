// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Me } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { EmptyState } from '../src/account/EmptyState';
import { card, catHome, catList, catProduct, fakeApi, me, ok } from './helpers/fake-api';

/* Ruling 429 (Showroom Phase 3): the category band, the product page's store link and price box,
   and the empty states. Synthetic products. */

let f: ReturnType<typeof fakeApi>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T06:00:00.000Z'));
  f = fakeApi();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

async function open(hash: string, m: Me = me()) {
  window.history.replaceState(null, '', `/${hash}`);
  f.api({ 'GET /me': [ok(m)] });
  render(<App />);
  await screen.findByRole('banner');
  return userEvent.setup();
}

describe('Ruling 429: Shop, product, cart', () => {
  it('review P1 point 28: one light band for every category, the yellow "See all"', async () => {
    f.api({
      'GET /catalogue/home': [catHome()],
      'GET /catalogue/products?category=IT': [catList([card(1)], { total: 59 })],
    });
    const user = await open('#shop');
    const h = await screen.findByRole('heading', { name: 'IT', level: 2 });
    const band = h.closest('header')!;
    expect(band).toHaveClass('lp-band', 'is-plain');
    expect(band).not.toHaveClass('is-dark');
    expect(band.getAttribute('style')).toBeNull();
    expect(band.querySelector('.lp-band-art')).toBeNull();
    expect(within(band).getByRole('link', { name: /See all 59 products/ })).toBeInTheDocument();

    f.api({ 'GET /catalogue/products?category=SDA': [catList([card(2)], { total: 9 })] });
    await user.click(screen.getByRole('link', { name: 'Small domestic appliances' }));
    const h2 = await screen.findByRole('heading', { name: 'Small domestic appliances', level: 2 });
    const light = h2.closest('header')!;
    expect(light).toHaveClass('lp-band', 'is-plain');
    expect(light.getAttribute('style')).toBeNull();
  });

  it("the product's store link carries the brand's colour block and its logo on a chip", async () => {
    f.api({
      [`GET /catalogue/products/${card(1).id}`]: [catProduct({ brand: 'HP', brandSlug: 'hp' })],
    });
    await open(`#product/${card(1).id}`);
    const link = await screen.findByRole('link', { name: 'Visit the GroNext HP store' });
    expect(link).toHaveAttribute('href', '#brand/hp');
    expect(link).toHaveClass('has-rule');
    expect(link.style.getPropertyValue('--pp-rule')).toBe('#024AD8');
    const logo = link.querySelector('img')!;
    expect(logo.getAttribute('alt')).toBe('');
    expect(logo.getAttribute('src')).toMatch(/logo-hp\.svg$/);
  });

  it('a brand without a kit: the plain link, no colour block, no logo', async () => {
    f.api({
      [`GET /catalogue/products/${card(1).id}`]: [catProduct({ brandSlug: 'nimbus' })],
    });
    await open(`#product/${card(1).id}`);
    const link = await screen.findByRole('link', { name: 'Visit the GroNext Nimbus store' });
    expect(link).not.toHaveClass('has-rule');
    expect(link.querySelector('img')).toBeNull();
  });

  it('an empty state: an icon circle, the headline, one line and one yellow button', () => {
    const { container } = render(<EmptyState kind="cart" />);
    expect(container.querySelector('.es-ic svg')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Your cart is empty.' })).toBeInTheDocument();
    expect(screen.getByText('Add products from the Shop.')).toBeInTheDocument();
    const go = screen.getByRole('link', { name: 'Go to Shop' });
    expect(go).toHaveAttribute('href', '#shop');
    expect(go).toHaveClass('btn', 'primary');
    cleanup();
    render(<EmptyState kind="noResults" title="No products match “zzqx”" />);
    expect(screen.getByRole('heading', { name: 'No products match “zzqx”' })).toBeInTheDocument();
  });
});
