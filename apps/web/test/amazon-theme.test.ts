import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Ruling 410 (owner 23-11-2026: "Amazon is grey-white with yellow buttons; ours is pure white"):
 * a grey-white page with white cards, the light search band with a white field, Amazon's yellow
 * "Add to cart", orange-yellow for the stronger step, white secondary buttons. Every colour comes
 * from a token in styles/tokens.css; amber stays for brand marks and accents, never a button.
 */
const src = new URL('../src/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, src), 'utf8');
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`));
  expect(m, `${sel} rule`).not.toBeNull();
  return m![1]!;
};

describe('Ruling 410: the Amazon-style theme', () => {
  const tokens = read('styles/tokens.css');
  const app = read('account/app.css');
  const orders = read('orders/orders.css');

  it('the tokens hold the Amazon values', () => {
    for (const [name, value] of [
      ['--page-bg', '#eaeded'],
      ['--card-bg', '#ffffff'],
      ['--search-band', '#eaeded'],
      ['--btn-primary', '#f49a0f'],
      ['--btn-primary-pressed', '#dc8a0c'],
      ['--btn-buy', '#ffa41c'],
      ['--btn-buy-pressed', '#fa8900'],
      ['--btn-text', '#0f1111'],
      ['--btn-secondary', '#ffffff'],
      ['--btn-secondary-edge', '#d5d9d9'],
    ])
      expect(tokens).toMatch(new RegExp(`${name}:\\s*${value};`));
  });

  it('the page is grey-white; the band is the search band with a white field', () => {
    expect(read('styles/base.css')).toMatch(/background:\s*var\(--page-bg\)/);
    expect(rule(app, '.app')).toMatch(/background:\s*var\(--page-bg\)/);
    expect(rule(app, '.band')).toMatch(/background:\s*var\(--search-band\)/);
    expect(rule(app, '.search input')).toMatch(/background:\s*var\(--card-bg\)/);
  });

  it('main actions are yellow; orange only for the final step (Send order request), dark text', () => {
    const atc = rule(orders, '.app .atc-btn');
    expect(atc).toMatch(/background:\s*var\(--btn-primary\)/);
    expect(atc).toMatch(/color:\s*var\(--btn-text\)/);
    // the button rule (review P1, Ruling 432): Proceed, Continue, Buy again are yellow
    const go = rule(app, '.app .btn.primary');
    expect(go).toMatch(/background:\s*var\(--btn-primary\)/);
    expect(go).toMatch(/color:\s*var\(--btn-text\)/);
    expect(rule(app, '.app .btn.primary.buy')).toMatch(/background:\s*var\(--btn-buy\)/);
    expect(rule(app, '.app .btn.act.buy')).toMatch(/background:\s*var\(--btn-primary\)/);
    expect(rule(app, '.dd-btn.gold')).toMatch(/background:\s*var\(--btn-primary\)/);
    expect(rule(orders, '.again-pill')).toMatch(/background:\s*var\(--btn-primary\)/);
  });

  it('secondary buttons are white with a light grey edge', () => {
    const act = rule(app, '.app .btn.act');
    expect(act).toMatch(/background:\s*var\(--btn-secondary\)/);
    expect(act).toMatch(/border:\s*1px solid var\(--btn-secondary-edge\)/);
  });

  it('no button paints itself amber or gold', () => {
    for (const sel of [
      '.pill',
      '.range-apply',
      '.team-call',
      '.dd-btn.primary',
      '.app .btn.primary',
    ])
      expect(rule(app, sel)).not.toMatch(/var\(--(amber-500|gold-400)\)/);
    expect(rule(orders, '.app .atc-btn')).not.toMatch(/var\(--(amber-500|gold-400)\)/);
  });
});
