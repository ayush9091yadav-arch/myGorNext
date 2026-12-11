import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { badge, brand, cardGap, hero, ink, light, r, radius, skeleton, t } from '../src/index.js';

/**
 * Ruling 210: the web keeps its tokens as CSS custom properties, the app reads this package.
 * Every mapped variable must hold the same value in both, so the two cannot drift again.
 */
const css = readFileSync(
  fileURLToPath(new URL('../../../apps/web/src/styles/tokens.css', import.meta.url)),
  'utf8',
);

function cssVars(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi))
    out.set(m[1]!, m[2]!.trim().toLowerCase());
  return out;
}
const vars = cssVars(css);

const MAP: [string, string | number][] = [
  // Home banners (Ruling 419)
  ['--hero-1-from', hero.tones[0].from],
  ['--hero-1-to', hero.tones[0].to],
  ['--hero-2-from', hero.tones[1].from],
  ['--hero-2-to', hero.tones[1].to],
  ['--hero-3-from', hero.tones[2].from],
  ['--hero-3-to', hero.tones[2].to],
  ['--hero-fade', hero.fade],
  ['--hero-dot', hero.dot],
  ['--hero-step-hover', hero.stepHover],
  // product badges (Ruling 408)
  ['--badge-offer-bg', badge.offerBg],
  ['--badge-offer-fg', badge.offerFg],
  ['--badge-offer-edge', badge.offerEdge],
  ['--badge-bestseller-bg', badge.bestsellerBg],
  ['--badge-bestseller-fg', badge.bestsellerFg],
  ['--badge-new-bg', badge.newBg],
  ['--badge-new-fg', badge.newFg],
  ['--badge-back-bg', badge.backBg],
  ['--badge-back-fg', badge.backFg],
  ['--badge-bundle-bg', badge.bundleBg],
  ['--badge-bundle-fg', badge.bundleFg],
  // account screens (decision 90)
  ['--ink-900', t.ink900],
  ['--ink-700', t.ink700],
  ['--ink-600', t.ink600],
  ['--ink-500', t.ink500],
  ['--line-300', t.line300],
  ['--line-200', t.line200],
  ['--floor-100', t.floor],
  ['--tile-50', t.tile],
  ['--photo-bg', t.photoBg], // Ruling 407
  // Ruling 410: Amazon-style page, cards and buttons
  ['--page-bg', t.pageBg],
  ['--card-bg', t.cardBg],
  ['--card-gap', `${cardGap}px`],
  ['--search-band', t.searchBand],
  ['--btn-primary', t.btnPrimary],
  ['--btn-primary-pressed', t.btnPrimaryPressed],
  ['--btn-buy', t.btnBuy],
  ['--btn-buy-pressed', t.btnBuyPressed],
  ['--btn-text', t.btnText],
  ['--btn-secondary', t.btnSecondary],
  ['--btn-secondary-edge', t.btnSecondaryEdge],
  ['--btn-secondary-pressed', t.btnSecondaryPressed],
  ['--link', t.link], // Ruling 452
  ['--link-hover', t.linkPressed],
  ['--color-select-bg', t.selectBg], // owner 27-11 checkout
  ['--color-select-edge', t.selectEdge],
  ['--color-select-chip-edge', t.selectChipEdge],
  ['--surface', t.surface],
  ['--band', t.band],
  ['--amber-500', t.amber500],
  ['--amber-600', t.amber600],
  ['--amber-100', t.amber100],
  ['--amber-800', t.amber800],
  ['--gold-400', t.gold400],
  ['--age-2', t.age2],
  ['--age-3', t.age3],
  ['--red-700', t.red700],
  ['--red-50', t.red50],
  ['--green-700', t.green700],
  ['--green-50', t.green50],
  ['--r-badge', `${r.badge}px`],
  ['--r-tile', `${r.tile}px`],
  ['--r-card', `${r.card}px`],
  ['--r-sheet', `${r.sheet}px`],
  ['--r-search', `${r.search}px`],
  ['--r-pill', `${r.pill}px`],
  // Ruling 406: skeleton placeholders
  ['--skel-fill', skeleton.fill],
  ['--skel-pulse', `${skeleton.pulseMs}ms`],
  // light theme (decision 89)
  ['--color-bg', light.bg],
  ['--color-surface', light.surface],
  ['--color-surface-2', light.surface2],
  ['--color-text', light.text],
  ['--color-text-2', light.text2],
  ['--color-text-muted', light.textMuted],
  ['--color-border', light.border],
  ['--color-border-strong', light.borderStrong],
  ['--color-input-edge', light.inputEdge],
  ['--color-primary', light.primary],
  ['--color-primary-hover', light.primaryHover],
  ['--color-cta', light.cta],
  ['--color-cta-hover', light.ctaHover],
  ['--color-accent', light.accent],
  ['--color-danger', light.danger],
  ['--color-tint', light.tint],
  ['--color-note-bg', light.noteBg],
  ['--color-note-edge', light.noteEdge],
  ['--color-tab-active', light.tabActive],
  ['--bar-top', light.barTop],
  ['--bar-mid', light.barMid],
  ['--bar-end', light.barEnd],
  ['--color-brand-gold', brand.gold],
  ['--color-brand-grey', brand.grey],
  ['--radius-sm', `${radius.sm}px`],
  ['--radius-md', `${radius.md}px`],
  ['--radius-lg', `${radius.lg}px`],
  // sign-in screens (direction F)
  ['--color-ink', ink.ink],
  ['--color-ink-2', ink.ink2],
  ['--color-mute', ink.mute],
  ['--color-tone', ink.tone],
  ['--color-field-edge', ink.field],
  ['--color-line-soft', ink.line],
  ['--color-line-bar', ink.lineBar],
  ['--color-yellow', ink.yellow],
  ['--color-error', ink.error],
  ['--color-error-bg', ink.errorBg],
  ['--color-success', ink.success],
  ['--color-disabled-bg', ink.disabledBg],
  ['--color-disabled-text', ink.disabledText],
  ['--color-placeholder', ink.placeholder],
];

it('the banner fade is the page colour (Ruling 419)', () => {
  expect(hero.fade).toBe(t.pageBg);
});

describe('design tokens: packages/ui and the web tokens.css agree (Ruling 210)', () => {
  it.each(MAP)('%s', (name, value) => {
    expect(vars.get(name), `${name} missing from tokens.css`).toBeDefined();
    expect(vars.get(name)).toBe(String(value).toLowerCase());
  });

  it('the brand palette is the owner palette', () => {
    expect(brand).toMatchObject({
      black: '#171717',
      amber: '#F49A0F',
      gold: '#FFCC00',
      grey: '#888888',
    });
  });
});
