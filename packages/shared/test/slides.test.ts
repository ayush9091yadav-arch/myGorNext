import { describe, expect, it } from 'vitest';
import {
  BUNDLED_SLIDE_ALTS,
  MAX_LOGIN_SLIDES,
  nextSlide,
  SLIDE_ASPECT,
  SLIDE_AUTO_MS,
  slideAltProblem,
  slideAutoAdvance,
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
      'Your invoices and outstanding, anytime',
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

describe('Ruling 392: the new bundled slide set and the carousel rules', () => {
  it('five sentence-case headlines, in order, with no ordering words', () => {
    expect([...BUNDLED_SLIDE_ALTS]).toEqual([
      'All your brands in one place',
      'Customer offers, clear and simple',
      'Find any product in a few taps',
      'Your invoices and outstanding, anytime',
      'Your GroNext team, one call away',
    ]);
    expect(BUNDLED_SLIDE_ALTS.length).toBeLessThanOrEqual(MAX_LOGIN_SLIDES);
    for (const a of BUNDLED_SLIDE_ALTS) {
      // Sentence case: a capital first letter, no word in capitals (GroNext is a name).
      expect(a[0], a).toMatch(/[A-Z]/);
      expect(a, a).not.toMatch(/\b[A-Z]{2,}\b/);
      expect(a, a).not.toMatch(/partner portal|partner\b/i);
      expect(slideAltProblem(a, true), a).toBeNull();
    }
  });

  it('the pictures are 1080 x 900 and the carousel moves every 4 s', () => {
    expect(SLIDE_ASPECT).toBeCloseTo(1.2);
    expect(SLIDE_AUTO_MS).toBe(4000);
  });

  it('auto-advance: never with Reduce Motion, while held, hidden, or with one slide', () => {
    const on = { count: 5, reduced: false, paused: false };
    expect(slideAutoAdvance(on)).toBe(true);
    expect(slideAutoAdvance({ ...on, reduced: true })).toBe(false);
    expect(slideAutoAdvance({ ...on, paused: true })).toBe(false);
    expect(slideAutoAdvance({ ...on, hidden: true })).toBe(false);
    expect(slideAutoAdvance({ ...on, count: 1 })).toBe(false);
    expect(slideAutoAdvance({ ...on, count: 0 })).toBe(false);
  });

  it('the next slide wraps round to the first', () => {
    expect(nextSlide(0, 5)).toBe(1);
    expect(nextSlide(4, 5)).toBe(0);
    expect(nextSlide(0, 1)).toBe(0);
    expect(nextSlide(3, 0)).toBe(0);
  });
});
