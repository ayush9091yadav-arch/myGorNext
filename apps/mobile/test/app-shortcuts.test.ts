import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Me, Role } from '@mygronext/shared';
import { createShortcutInbox, shortcutPlan } from '../src/shortcuts';

// Owner 23-11-2026: the long-press quick actions open their screen, only after sign-in, and a
// role that may not see one lands on Home.

const me = (role: Role, ordering = true): Pick<Me, 'role' | 'features'> => ({
  role,
  features: { deliveries: false, messages: false, ordering, push: false },
});

describe('shortcutPlan', () => {
  it('the owner gets every target', () => {
    expect(shortcutPlan('search', me('owner'))).toEqual({ kind: 'search' });
    expect(shortcutPlan('orders', me('owner'))).toEqual({ kind: 'orders' });
    expect(shortcutPlan('wishlist', me('owner'))).toEqual({ kind: 'go', dest: 'wishlist' });
    expect(shortcutPlan('cart', me('owner'))).toEqual({ kind: 'go', dest: 'cart' });
  });

  it('a role that may not order: Cart lands on Home', () => {
    expect(shortcutPlan('cart', me('viewer'))).toEqual({ kind: 'go', dest: 'home' });
    expect(shortcutPlan('wishlist', me('viewer'))).toEqual({ kind: 'go', dest: 'wishlist' });
  });

  it('ordering off: Orders and Cart land on Home', () => {
    expect(shortcutPlan('orders', me('owner', false))).toEqual({ kind: 'go', dest: 'home' });
    expect(shortcutPlan('cart', me('owner', false))).toEqual({ kind: 'go', dest: 'home' });
  });

  it('every role may search (all have the catalogue); Accounts and Viewer have no orders', () => {
    for (const r of ['owner', 'accounts', 'purchaser', 'viewer'] as const)
      expect(shortcutPlan('search', me(r))).toEqual({ kind: 'search' });
    expect(shortcutPlan('orders', me('accounts'))).toEqual({ kind: 'go', dest: 'home' });
    expect(shortcutPlan('orders', me('viewer'))).toEqual({ kind: 'go', dest: 'home' });
    expect(shortcutPlan('orders', me('purchaser'))).toEqual({ kind: 'orders' });
    expect(shortcutPlan('cart', me('purchaser'))).toEqual({ kind: 'go', dest: 'cart' });
  });
});

describe('the shortcut inbox', () => {
  it('holds only a shortcut link until it is taken, once', () => {
    const inbox = createShortcutInbox();
    expect(inbox.put('https://example.com')).toBe(false);
    expect(inbox.put('mygronext://ledger')).toBe(false);
    expect(inbox.take()).toBeNull();
    expect(inbox.put('mygronext://orders')).toBe(true);
    expect(inbox.take()).toBe('orders');
    expect(inbox.take()).toBeNull();
  });

  it('the latest link wins and listeners hear of it', () => {
    const inbox = createShortcutInbox();
    const heard = vi.fn();
    const off = inbox.subscribe(heard);
    inbox.put('mygronext://cart');
    inbox.put('mygronext://wishlist');
    expect(heard).toHaveBeenCalledTimes(2);
    expect(inbox.take()).toBe('wishlist');
    off();
    inbox.put('mygronext://cart');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('a link taken while signed out waits for sign-in (only Home takes it)', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
    // App.tsx feeds the inbox from every source; only the signed-in Home reads it.
    const app = src('App.tsx');
    expect(app).toContain('Linking.getInitialURL()');
    expect(app).toContain("Linking.addEventListener('url'");
    expect(app).toContain('shortcutUrl');
    expect(app).not.toContain('shortcutInbox.take');
    expect(src('Home.tsx')).toContain('shortcutInbox.take()');
    expect(src('login/LoginScreen.tsx')).not.toContain('shortcutInbox');
  });
});
