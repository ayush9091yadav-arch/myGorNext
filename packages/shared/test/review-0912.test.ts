import { describe, expect, it } from 'vitest';
import {
  OrderSubmit,
  ROLE_CHANGED,
  STORE_BLOCKED,
  orderErrorText,
  signedOutText,
} from '../src/index.js';

// Deep review 09-12-2026: the words the web and the app show for the new codes.
describe('review 09-12 shared words and shapes', () => {
  it('store_changed (hunt M2) has its own words, and a submit may name the store it reviewed', () => {
    expect(orderErrorText('store_changed')).toMatch(/switched to another store/);
    expect(orderErrorText('store_changed')).not.toBe(orderErrorText(undefined));
    const hash = 'a'.repeat(64);
    expect(OrderSubmit.safeParse({ payloadHash: hash }).success).toBe(true);
    expect(
      OrderSubmit.safeParse({ payloadHash: hash, firmId: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b' })
        .success,
    ).toBe(true);
    expect(OrderSubmit.safeParse({ payloadHash: hash, firmId: 'C-1' }).success).toBe(false);
  });

  it('role_changed and store_blocked (L2) are sign-outs that say why; anything else says nothing', () => {
    expect([ROLE_CHANGED, STORE_BLOCKED]).toEqual(['role_changed', 'store_blocked']);
    expect(signedOutText(ROLE_CHANGED)).toBe(
      'Your role in this store was changed. Please sign in again.',
    );
    expect(signedOutText(STORE_BLOCKED)).toMatch(/contact GroNext team/);
    for (const c of ['unauthenticated', 'session_rotated', undefined])
      expect(signedOutText(c)).toBeNull();
  });
});
