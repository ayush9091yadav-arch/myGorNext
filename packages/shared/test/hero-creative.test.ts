import { describe, expect, it } from 'vitest';
import {
  amountLead,
  mixColor,
  slideBrandSlug,
  slideLook,
  slideTone,
  SLIDE_GROUND,
} from '../src/index.js';

describe('Home hero brand creatives (Home preview 11-12-2026)', () => {
  it('mixes a colour towards ink', () => {
    expect(mixColor('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mixColor('#123456', '#000000', 0)).toBe('#123456');
  });
  it('a slide without a brand kit stands on the GroNext navy, deepened', () => {
    expect(slideTone({ kit: null, brand: null }).deep).toBe(
      mixColor(SLIDE_GROUND, '#0B0F14', 0.72),
    );
  });
  it('an amount in the headline leads; none: null', () => {
    expect(amountLead('₹5,000 off HP laptops for your customers')).toEqual({
      amount: '₹5,000 off',
      rest: 'HP laptops for your customers',
    });
    expect(amountLead('Up to ₹2,000 cashback on fridges')).toEqual({
      amount: 'Up to ₹2,000 cashback',
      rest: 'on fridges',
    });
    expect(amountLead('No-cost EMI on Midea fridges')).toBeNull();
  });
  it('the look by what a slide carries; the logo slug by kit, else brand', () => {
    expect(slideLook({ art: null, products: [] })).toBe('plain');
    expect(slideLook({ art: null, products: [{} as never] })).toBe('cutout');
    expect(slideBrandSlug({ kit: null, brand: 'Bosch' })).toBe('bosch');
    expect(slideBrandSlug({ kit: null, brand: null })).toBeNull();
  });
});
