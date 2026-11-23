import { can, shortcutFromUrl, type AppShortcutId, type Me } from '@mygronext/shared';
import type { Dest } from './account/model';
import { mayOrder, mayViewOrders } from './ordering/model';

/**
 * App shortcuts (owner 23-11-2026): what a long-press quick action opens for this role. A
 * target the role may not see lands on Home (static shortcuts cannot depend on the role).
 */
export type ShortcutPlan = { kind: 'search' } | { kind: 'orders' } | { kind: 'go'; dest: Dest };

const HOME: ShortcutPlan = { kind: 'go', dest: 'home' };

export function shortcutPlan(id: AppShortcutId, me: Pick<Me, 'role' | 'features'>): ShortcutPlan {
  switch (id) {
    case 'search':
      return can(me.role, 'catalogue.view') ? { kind: 'search' } : HOME;
    case 'orders':
      return mayViewOrders(me) ? { kind: 'orders' } : HOME;
    case 'wishlist':
      return { kind: 'go', dest: 'wishlist' };
    case 'cart':
      return mayOrder(me) ? { kind: 'go', dest: 'cart' } : HOME;
  }
}

/**
 * Where a quick action waits until the signed-in Home takes it: App.tsx puts every deep link
 * (cold start, a running app, the iOS launch prop) in; only Home takes it out, so a link that
 * came while signed out opens after sign-in. Memory only; the latest link wins.
 */
export function createShortcutInbox() {
  let pending: AppShortcutId | null = null;
  const listeners = new Set<() => void>();
  return {
    /** True when the link was a shortcut (anything else is ignored). */
    put(url: string | null | undefined): boolean {
      const id = shortcutFromUrl(url);
      if (id === null) return false;
      pending = id;
      listeners.forEach((l) => l());
      return true;
    },
    take(): AppShortcutId | null {
      const id = pending;
      pending = null;
      return id;
    },
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

export const shortcutInbox = createShortcutInbox();
