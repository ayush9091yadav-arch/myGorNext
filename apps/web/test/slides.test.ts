import { describe, expect, it } from 'vitest';
import { BUNDLED_SLIDES } from '../src/login/slides';

describe('bundled fallback slides (Ruling 58)', () => {
  it('carry the pilot-true headlines, in order', () => {
    expect(BUNDLED_SLIDES.map((s) => s.alt)).toEqual([
      'All our brands, one partner',
      'Live offers and cashback',
      'New launches as they land',
      'Your ledger and invoices, anytime',
      'Your GroNext team, one call away',
    ]);
  });

  it('promise nothing the read-only pilot lacks: no ordering, cart or tracking', () => {
    for (const s of BUNDLED_SLIDES)
      expect(s.alt).not.toMatch(/order|cart|basket|track|buy|checkout|deliver|pay/i);
  });
});
