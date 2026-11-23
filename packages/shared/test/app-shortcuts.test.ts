import { describe, expect, it } from 'vitest';
import { APP_SCHEME, APP_SHORTCUTS, shortcutFromUrl, shortcutUrl } from '../src/index.js';

// Owner 23-11-2026: long-press the app icon for Search, Orders, Wish List and Cart.

describe('APP_SHORTCUTS', () => {
  it('are the four quick actions, in order, at most four', () => {
    expect(APP_SHORTCUTS.map((s) => s.id)).toEqual(['search', 'orders', 'wishlist', 'cart']);
    expect(APP_SHORTCUTS.map((s) => s.title)).toEqual(['Search', 'Orders', 'Wish List', 'Cart']);
    expect(APP_SHORTCUTS.length).toBeLessThanOrEqual(4);
  });

  it('use the web hash routes and the iOS SF Symbols', () => {
    expect(APP_SHORTCUTS.map((s) => s.hash)).toEqual(['#search', '#orders', '#wishlist', '#cart']);
    expect(APP_SHORTCUTS.map((s) => s.iosSymbol)).toEqual([
      'magnifyingglass',
      'shippingbox',
      'heart',
      'cart',
    ]);
  });
});

describe('shortcut deep links', () => {
  it('each shortcut is mygronext://<id>', () => {
    expect(APP_SCHEME).toBe('mygronext');
    expect(shortcutUrl('orders')).toBe('mygronext://orders');
    for (const s of APP_SHORTCUTS) expect(shortcutFromUrl(shortcutUrl(s.id))).toBe(s.id);
  });

  it('reads a trailing slash and any case of the scheme', () => {
    expect(shortcutFromUrl('mygronext://cart/')).toBe('cart');
    expect(shortcutFromUrl('MyGroNext://wishlist')).toBe('wishlist');
  });

  it('anything else is not a shortcut', () => {
    for (const u of [
      null,
      undefined,
      '',
      'mygronext://',
      'mygronext://ledger',
      'mygronext://cart?x=1',
      'mygronext://cart#x',
      'mygronext://orders/123',
      'https://my.gronext.in/#cart',
      'exp://cart',
      'mygronext:cart',
      'mygronext://toString',
      'mygronext://constructor',
    ])
      expect(shortcutFromUrl(u)).toBeNull();
  });
});
