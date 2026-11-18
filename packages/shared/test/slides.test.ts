import { describe, expect, it } from 'vitest';
import {
  BUNDLED_SLIDE_ALTS,
  MAX_LOGIN_SLIDES,
  slideAltProblem,
  slideImageProblem,
  slideProblem,
} from '../src/index.js';

const CDN = 'https://cdn.gronext.example';
const rules = { cdnOrigin: CDN, pilotReadOnly: true };

describe('login slide rules (Ruling 46/58, Task 12c)', () => {
  it('accepts an https PNG, WebP or JPEG on the configured CDN origin', () => {
    for (const p of ['/s/1.png', '/s/2.webp', '/s/3.jpg', '/s/4.JPEG', '/s/5.webp?v=2'])
      expect(slideImageProblem(`${CDN}${p}`, CDN), p).toBeNull();
  });

  it('refuses http, another host, a look-alike host, credentials and other file types', () => {
    const bad = [
      'http://cdn.gronext.example/s/1.png',
      'https://evil.example/s/1.png',
      'https://cdn.gronext.example.evil.example/s/1.png',
      'https://user:pw@cdn.gronext.example/s/1.png',
      'https://cdn.gronext.example:8443/s/1.png',
      `${CDN}/s/1.svg`,
      `${CDN}/s/1.gif`,
      `${CDN}/`,
      '/assets/slide-1.webp',
      'javascript:alert(1)',
      `${CDN}/${'a'.repeat(2050)}.png`,
    ];
    for (const u of bad) expect(slideImageProblem(u, CDN), u).not.toBeNull();
  });

  it('refuses every image when no CDN origin is configured', () => {
    expect(slideImageProblem(`${CDN}/s/1.png`, undefined)).toMatch(/SLIDES_CDN_ORIGIN/);
  });

  it('alt text is required, plain and at most 200 characters', () => {
    expect(slideAltProblem('Live offers and cashback', true)).toBeNull();
    for (const a of ['', '   ', 'x'.repeat(201), 'two\nlines'])
      expect(slideAltProblem(a, true), JSON.stringify(a)).not.toBeNull();
  });

  it('while the pilot is read-only, alt text may not promise ordering, tracking or payment', () => {
    const banned = [
      'Order in one tap',
      'Your cart, anywhere',
      'Fill your basket',
      'Track every delivery',
      'Buy direct from brands',
      'Fast checkout',
      'Quick check out',
      'Next-day deliveries',
      'Payments made simple',
      'Reorder your bestsellers',
      'ORDERS ARRIVE FAST',
      // 12c review M4
      'Pay in one tap',
      'Paid on time, every time',
      'Pays later',
      'Purchase direct from brands',
      'Purchases made easy',
      'Shop the new range',
      'Shopping made simple',
      'Visit our shops',
    ];
    for (const a of banned) expect(slideAltProblem(a, true), a).toMatch(/pilot/);
    // After the pilot, the same words are fine.
    for (const a of banned) expect(slideAltProblem(a, false), a).toBeNull();
    // The bundled set passes the pilot rule.
    for (const a of BUNDLED_SLIDE_ALTS) expect(slideAltProblem(a, true), a).toBeNull();
    // Words that only contain a banned stem are fine.
    for (const a of [
      'Your ledger and invoices, anytime',
      'Borderless brands',
      'Cartier-style displays',
      'Payroll-ready reports',
      'Workshop gallery',
      'Bishop & sons partners',
    ])
      expect(slideAltProblem(a, true), a).toBeNull();
  });

  it('a slide needs an order from 1 to MAX_LOGIN_SLIDES', () => {
    expect(MAX_LOGIN_SLIDES).toBe(5);
    const s = { image: `${CDN}/s/1.png`, alt: 'Live offers and cashback' };
    expect(slideProblem({ ...s, order: 1 }, rules)).toBeNull();
    expect(slideProblem({ ...s, order: 5 }, rules)).toBeNull();
    for (const order of [0, 6, 1.5, -1])
      expect(slideProblem({ ...s, order }, rules)).not.toBeNull();
  });
});
