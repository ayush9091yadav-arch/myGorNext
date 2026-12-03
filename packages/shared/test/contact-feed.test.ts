import { describe, expect, it } from 'vitest';
import { ContactFeed } from '../src/index.js';

const good = {
  v: 1,
  phone: '+917926000000',
  reviewLogin: { enabled: true, until: '2026-12-10' },
};

describe('ContactFeed (Ruling 525, strict)', () => {
  it('accepts the documented body, with nulls', () => {
    expect(ContactFeed.parse(good)).toEqual(good);
    const off = { v: 1, phone: null, reviewLogin: { enabled: false, until: null } };
    expect(ContactFeed.parse(off)).toEqual(off);
  });

  it('refuses an extra key at the top or inside reviewLogin', () => {
    expect(ContactFeed.safeParse({ ...good, email: 'x@y.in' }).success).toBe(false);
    expect(
      ContactFeed.safeParse({ ...good, reviewLogin: { ...good.reviewLogin, code: '12345678' } })
        .success,
    ).toBe(false);
  });

  it('refuses a missing key', () => {
    for (const k of ['v', 'phone', 'reviewLogin'] as const) {
      const body: Record<string, unknown> = { ...good };
      delete body[k];
      expect(ContactFeed.safeParse(body).success).toBe(false);
    }
    expect(ContactFeed.safeParse({ ...good, reviewLogin: { enabled: true } }).success).toBe(false);
    expect(ContactFeed.safeParse({ ...good, reviewLogin: { until: null } }).success).toBe(false);
  });

  it('refuses another version, a bad number, a bad date or a non-boolean switch', () => {
    expect(ContactFeed.safeParse({ ...good, v: 2 }).success).toBe(false);
    for (const phone of ['7926000000', '+91 79260 00000', '+9107926000000', '+14155550100', ''])
      expect(ContactFeed.safeParse({ ...good, phone }).success).toBe(false);
    for (const until of ['2026-02-30', '10-12-2026', '2026-12-10T00:00:00Z', ''])
      expect(
        ContactFeed.safeParse({ ...good, reviewLogin: { enabled: true, until } }).success,
      ).toBe(false);
    expect(
      ContactFeed.safeParse({ ...good, reviewLogin: { enabled: 'true', until: null } }).success,
    ).toBe(false);
  });
});
