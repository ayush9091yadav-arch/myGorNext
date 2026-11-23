import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Ruling 407 (owner 23-11-2026, "grey like Amazon"): every product photo, tile or thumbnail, sits
 * on the light grey `--photo-bg` box, contained (never cropped), centred, with a small inset.
 * The card and the text under a tile stay white (the page is grey-white since Ruling 410).
 */
const src = new URL('../src/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, src), 'utf8');
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`));
  expect(m, `${sel} rule`).not.toBeNull();
  return m![1]!;
};

describe('Ruling 407: product photos on a light grey box', () => {
  it('tokens.css has --photo-bg #f7f7f7 inside white cards on the grey-white page (Ruling 410)', () => {
    const tokens = read('styles/tokens.css');
    expect(tokens).toMatch(/--photo-bg:\s*#f7f7f7;/);
    expect(tokens).toMatch(/--card-bg:\s*#ffffff;/);
    expect(tokens).toMatch(/--page-bg:\s*#eaeded;/);
  });

  it('the shared photo box (.ph-box) is the grey token, the photo contained with an inset', () => {
    const css = read('catalogue/catalogue.css');
    expect(rule(css, '.ph-box')).toMatch(/background:\s*var\(--photo-bg\)/);
    const img = rule(css, '.ph-box img');
    expect(img).toMatch(/object-fit:\s*contain/);
    expect(img).toMatch(/padding:\s*\d+%/);
  });

  it('document line thumbnails use the same grey box; the photo is not painted white', () => {
    const css = read('account/app.css');
    expect(rule(css, '.dd-thumb')).toMatch(/background:\s*var\(--photo-bg\)/);
    const img = rule(css, '.dd-thumb img');
    expect(img).toMatch(/object-fit:\s*contain/);
    expect(img).toMatch(/padding:/);
    expect(img).not.toMatch(/background:\s*var\(--surface\)/);
  });

  it('no stylesheet hard-codes the photo grey', () => {
    for (const f of [
      'catalogue/catalogue.css',
      'catalogue/landing.css',
      'catalogue/offers.css',
      'catalogue/results.css',
      'orders/orders.css',
      'account/app.css',
    ])
      expect(read(f).toLowerCase(), f).not.toContain('#f7f7f7');
  });
});
