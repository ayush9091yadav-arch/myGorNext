import { describe, expect, it } from 'vitest';
import { PUBLIC_CONTACT_PATH, PublicContact, callUrl } from '../src/index.js';

// Owner 03-12-2026: one GroNext contact number, set in Sales Connect.
describe('the public contact answer', () => {
  it('is the number or null, and nothing else', () => {
    expect(PUBLIC_CONTACT_PATH).toBe('/public/contact');
    expect(PublicContact.parse({ phone: '+917926000000' })).toEqual({ phone: '+917926000000' });
    expect(PublicContact.parse({ phone: null })).toEqual({ phone: null });
    for (const bad of [
      {},
      { phone: '7926000000' },
      { phone: '+910000000000' },
      { phone: '+44 20 7946 0000' },
      { phone: '+917926000000', extra: 1 },
      { phone: '' },
    ])
      expect(PublicContact.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('callUrl is a tel: link for a known number and null for none (no dead button)', () => {
    expect(callUrl('+917926000000')).toBe('tel:+917926000000');
    expect(callUrl(null)).toBeNull();
    expect(callUrl(undefined)).toBeNull();
    expect(callUrl('12345')).toBeNull();
  });
});
