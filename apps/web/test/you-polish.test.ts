import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Ruling 452 (owner 26-11-2026, on the Switch Business Partner sheet and the You page: "the yellow
 * colour and these designs ... look like AI slop"): You, the switch sheet and Orders read like a
 * real product's account lists: white groups parted by hairlines, no decorative icon tiles, no
 * badges for plain facts, no tinted cards or coloured card edges, links in the link teal, yellow
 * only on the buttons.
 */
const src = new URL('../src/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, src), 'utf8');
const rule = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`));
  expect(m, `${sel} rule`).not.toBeNull();
  return m![1]!;
};

describe('Ruling 452: Switch Business Partner and the You row', () => {
  const css = read('account/app.css');
  const tsx = read('account/FirmSwitch.tsx');

  it('no building tile in the rows or the You row; the role is grey words, not a badge', () => {
    expect(tsx).not.toMatch(/fs-tile/);
    expect(css).not.toMatch(/\.fs-tile\s*\{/);
    const role = rule(css, '.fs-role');
    expect(role).not.toMatch(/background|border|padding/);
    expect(css).toMatch(
      /\.fs-row-code \+ \.fs-role::before,\s*\n\.yp-meta > span \+ \.fs-role::before \{\s*content: '·';/,
    );
  });

  it('rows are one list parted by hairlines: no border or tint per row, no tinted current card', () => {
    const row = rule(css, '.fs-row');
    expect(row).toMatch(/border: 0;/);
    expect(row).toMatch(/min-height: 56px;/);
    expect(css).not.toMatch(/\.fs-row\.is-current \{/);
    expect(css).not.toMatch(/#f0f8f5/i);
    expect(rule(css, '.fs-list > li + li::before')).toMatch(/height: 1px;/);
    expect(rule(css, '.fs-title')).toMatch(/font-size: 17px;/);
  });

  it('the failure box has no side stripe; "Switch" on You is the link teal, not amber', () => {
    expect(rule(css, '.fs-error')).not.toMatch(/border-left/);
    expect(rule(css, '.yp-go')).toMatch(/color: var\(--link\);/);
    expect(rule(css, '.you-partner')).toMatch(/border: 0;/);
  });
});

describe('Ruling 452: You', () => {
  const css = read('account/phase4.css');
  it('the shortcuts are words and a chevron (no icon circle); the help card has no tinted tile', () => {
    expect(read('account/Account.tsx')).not.toMatch(/you-ic/);
    expect(css).not.toMatch(/\.you-ic\s*\{/);
    expect(rule(read('account/app.css'), '.help-ic')).not.toMatch(/background/);
    expect(rule(css, '.page.you .see-all')).toMatch(/color: var\(--link\);/);
  });
  it('Log out is a plain white row; devices are a hairline list without icon tiles', () => {
    expect(rule(css, '.you-out')).toMatch(/background: var\(--card-bg\);/);
    expect(rule(css, '.page.you .device-ic')).toMatch(/display: none;/);
    expect(rule(css, '.page.you .device .tag')).toMatch(/background: none;/);
  });
});

describe('Ruling 452: Orders', () => {
  const css = read('orders/orders.css');
  const p4 = read('account/phase4.css');
  // owner 27-11: the list moved to OrdersList.tsx (the order page stays in OrdersPages.tsx)
  const tsx = read('orders/OrdersPages.tsx') + read('orders/OrdersList.tsx');
  it('no card per order with a coloured edge; rows parted by a hairline', () => {
    expect(p4).not.toMatch(/\.page\.orders \.or[ :{]/);
    expect(rule(css, '.or + .or')).toMatch(/border-top: 1px solid var\(--line-200\);/);
  });
  it('the state is a dot and words (no filled chip); the total uses tabular figures', () => {
    const chip = rule(css, '.or-chip[data-tone]');
    expect(chip).toMatch(/background: none;/);
    expect(chip).toMatch(/padding: 0;/);
    expect(tsx).toMatch(/className="or-dot"/);
    expect(tsx).not.toMatch(/cx\('badge', 'or-chip'/);
    expect(rule(css, '.or-total')).toMatch(/font-variant-numeric: tabular-nums;/);
  });
  it('a thumbnail only when the order has a real photo (no blank box)', () => {
    expect(tsx).toMatch(/\{photo && \(\s*<span className="or-photos"/);
    expect(tsx).not.toMatch(/<Photo id=\{null\}/);
  });
});
