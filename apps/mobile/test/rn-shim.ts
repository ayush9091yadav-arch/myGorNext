/**
 * A minimal stand-in for react-native in node tests: host components are plain strings, so a
 * component without state can be called as a function and its element tree read directly.
 */
import { vi } from 'vitest';

type Style =
  | Record<string, unknown>
  | Style[]
  | ((x: { pressed: boolean }) => Style)
  | null
  | undefined
  | false;
/** A Pressable's style may be a function of its state: read it at rest ({ pressed: false }). */
const flatten = (s: Style): Record<string, unknown> =>
  typeof s === 'function'
    ? flatten(s({ pressed: false }))
    : Array.isArray(s)
      ? Object.assign({}, ...s.map(flatten))
      : s
        ? { ...s }
        : {};

export const rnMock = () => ({
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  Pressable: 'Pressable',
  Switch: 'Switch',
  StyleSheet: { create: <T>(x: T): T => x, flatten, hairlineWidth: 1 },
  Linking: {
    openURL: vi.fn(() => Promise.resolve()),
    openSettings: vi.fn(() => Promise.resolve()),
  },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  Platform: { OS: 'ios', select: <T>(o: { ios?: T; default?: T }) => o.ios ?? o.default },
});

export { flatten };

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
/** Every element in a tree (host and composite), depth first. */
export function walk(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    const el = node as El;
    out.push(el);
    walk(el.props.children, out);
  }
  return out;
}

/** Plan 15: an inert expo-notifications for tests that render the Alerts settings. */
export const notificationsMock = () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: () => undefined,
  getPermissionsAsync: async () => ({ granted: false, status: 'undetermined', canAskAgain: true }),
  requestPermissionsAsync: async () => ({ granted: false, status: 'denied', canAskAgain: true }),
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setBadgeCountAsync: async () => true,
  getDevicePushTokenAsync: async () => ({ type: 'ios', data: '' }),
  addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
  addNotificationReceivedListener: () => ({ remove: () => undefined }),
  getLastNotificationResponseAsync: async () => null,
});
