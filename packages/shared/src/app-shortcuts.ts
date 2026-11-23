/**
 * App shortcuts (owner 23-11-2026, Amazon style): long-press the app icon for these quick
 * actions. One list for the phone (iOS quick actions, Android static shortcuts, both opening the
 * deep link `mygronext://<id>`) and the web app manifest (its hash route). At most four.
 */
export type AppShortcutId = 'search' | 'orders' | 'wishlist' | 'cart';

export interface AppShortcut {
  id: AppShortcutId;
  title: string;
  /** The web route the PWA shortcut opens. */
  hash: `#${AppShortcutId}`;
  /** The iOS SF Symbol shown beside the title. */
  iosSymbol: string;
}

/** The app's URL scheme (app.config `scheme`). */
export const APP_SCHEME = 'mygronext';

export const APP_SHORTCUTS: readonly AppShortcut[] = [
  { id: 'search', title: 'Search', hash: '#search', iosSymbol: 'magnifyingglass' },
  { id: 'orders', title: 'Orders', hash: '#orders', iosSymbol: 'shippingbox' },
  { id: 'wishlist', title: 'Wish List', hash: '#wishlist', iosSymbol: 'heart' },
  { id: 'cart', title: 'Cart', hash: '#cart', iosSymbol: 'cart' },
];

/** The deep link a shortcut opens: `mygronext://<id>`. */
export const shortcutUrl = (id: AppShortcutId): string => `${APP_SCHEME}://${id}`;

/**
 * The shortcut a deep link names, or null. Only the exact `mygronext://<id>` (a trailing slash
 * allowed) is read: no path, query or fragment, so a link from elsewhere can open nothing more.
 */
export function shortcutFromUrl(url: string | null | undefined): AppShortcutId | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([a-z]+)\/?$/i.exec(url ?? '');
  if (!m || m[1]?.toLowerCase() !== APP_SCHEME) return null;
  return APP_SHORTCUTS.find((s) => s.id === m[2])?.id ?? null;
}
