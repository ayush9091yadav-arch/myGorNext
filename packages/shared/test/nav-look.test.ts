import { describe, expect, it } from 'vitest';
import {
  BUSY_TEXT,
  ERROR_STATE,
  FIRM_STRIP_PAGES,
  OFFLINE_TEXT,
  YOU_LABEL,
  errorReason,
  showsFirmStrip,
} from '../src/index.js';

// Review P1 Part C (Ruling 432): the frame, You and the error block, shared by web and phone.
describe('review P1 point 12: where the firm strip shows', () => {
  it('Home, the cart, checkout, the orders, Outstanding and Documents', () => {
    expect(FIRM_STRIP_PAGES).toEqual([
      'home',
      'cart',
      'checkout',
      'orders',
      'order',
      'ordered',
      'outstanding',
      'documents',
    ]);
    for (const p of FIRM_STRIP_PAGES) expect(showsFirmStrip(p)).toBe(true);
  });

  it('nowhere else', () => {
    for (const p of [
      'shop',
      'product',
      'products',
      'brand',
      'account',
      'you',
      'wishlist',
      'letters',
      'notifications',
      'report',
    ])
      expect(showsFirmStrip(p)).toBe(false);
  });
});

describe('review P1 points 58 and 64: words', () => {
  it('the page is You', () => {
    expect(YOU_LABEL).toBe('You');
  });

  it('the error block: icon, headline, Try again', () => {
    expect(ERROR_STATE).toEqual({
      icon: 'alert',
      title: 'We could not load this',
      action: 'Try again',
    });
  });

  it('one reason line: busy says busy, offline says offline, else what did not load', () => {
    expect(errorReason('rate_limited', 'Your orders')).toBe(BUSY_TEXT);
    expect(errorReason('network', 'Your orders')).toMatch(/^myGroNext can’t be reached right now/);
    // H2: never blames the store's own internet alone
    expect(errorReason('network', 'Your orders')).not.toMatch(/^You are offline\./);
    expect(errorReason('internal', 'Your orders')).toBe('Your orders could not be loaded.');
    expect(errorReason(undefined, 'The catalogue')).toBe('The catalogue could not be loaded.');
    expect(errorReason('rate_limited', 'x')).not.toMatch(/connection/i);
  });

  it('the web offline bar', () => {
    expect(OFFLINE_TEXT).toMatch(/^You are offline\./);
  });
});
