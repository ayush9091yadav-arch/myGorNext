import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { LEGACY_PUSH_CHANNEL, PUSH_CHANNELS, PushData } from '@mygronext/shared';
import { Platform } from 'react-native';

/**
 * The only importer of expo-notifications (plan 15). Push uses the native token of the phone:
 * the FCM registration token on Android and the APNs device token on iPhone (Ruling 328).
 */
export interface AppPushProvider {
  /** True when this build can do push (extra.push) on a phone. */
  capable(): boolean;
  permission(): Promise<'granted' | 'denied' | 'undetermined'>;
  /** Makes the Android channels (one per group, Ruling 459) first. */
  request(): Promise<'granted' | 'denied'>;
  /** The native token: FCM on Android, APNs (lowercase hex) on iPhone. */
  token(): Promise<string>;
  onTap(cb: (d: PushData) => void): () => void;
  /** The tap that started the app. */
  initialTap(): Promise<PushData | null>;
  /** A push while the app is in front: refresh the bell. */
  onReceive(cb: () => void): () => void;
  canAskAgain(): Promise<boolean>;
  /** Ruling 458: the app icon count. A no-op when push is off or not granted; never throws. */
  setBadge(n: number): Promise<void>;
  /**
   * Ruling 541: on log out the phone drops its own push token (FCM deletes it; iPhone stops remote
   * notifications), so nothing reaches a logged-out phone even when the server never heard of the
   * log out. The next sign-in registers a new token. Never throws.
   */
  forget(): Promise<void>;
}

/** Ruling 320 (amended 08-12-2026): a push while the app is in front still shows a banner and plays the sound; the badge stays as the app sets it. */
Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
});

/** The notice and firm of a tap, only when both are UUIDs; anything else is ignored. */
export function tapData(raw: unknown): PushData | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const p = PushData.safeParse({ n: r['n'], firm: r['firm'] });
  return p.success ? p.data : null;
}

const field = (o: unknown, k: string): unknown =>
  o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined;

/**
 * The notice and firm of a tapped notification, from wherever this phone's system puts them
 * (Ruling 543). Our push carries `n` and `firm` at the top of its payload (docs/push-contract.md):
 * - Android gives them in `content.data` (the tapped notification's extras, or the FCM data);
 * - iPhone does NOT: there `content.data` is only the payload's `body` object, which our APNs
 *   payload does not have, so it is empty; the whole payload is under `trigger.payload`. Reading
 *   only `content.data` made every tap on an iPhone do nothing: the app just came to the front on
 *   the screen it was on (the owner's live case, 09-12-2026);
 * - `trigger.remoteMessage.data` is the FCM message itself, read last in case a phone leaves
 *   `content.data` empty.
 * Anything that is not two UUIDs is ignored, as before.
 */
export function tapOf(response: unknown): PushData | null {
  const request = field(field(response, 'notification'), 'request');
  const trigger = field(request, 'trigger');
  return (
    tapData(field(field(request, 'content'), 'data')) ??
    tapData(field(trigger, 'payload')) ??
    tapData(field(field(trigger, 'remoteMessage'), 'data'))
  );
}

const dataOf = (r: Notifications.NotificationResponse | null): PushData | null => tapOf(r);

/** The phone's "last tapped notification" is read once: forget it so no later read repeats it. */
function consumeLast(): void {
  void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
}

/** Ruling 459: one channel per group (idempotent), and the old single 'alerts' one deleted. */
async function makeChannels(): Promise<void> {
  for (const c of PUSH_CHANNELS)
    await Notifications.setNotificationChannelAsync(c.id, {
      name: c.name,
      importance:
        c.importance === 'high'
          ? Notifications.AndroidImportance.HIGH
          : Notifications.AndroidImportance.DEFAULT,
    });
  await Notifications.deleteNotificationChannelAsync(LEGACY_PUSH_CHANNEL);
}

export const realProvider: AppPushProvider = {
  capable() {
    const extra = Constants.expoConfig?.extra as { push?: unknown } | undefined;
    return extra?.push === true && (Platform.OS === 'ios' || Platform.OS === 'android');
  },
  async permission() {
    // Android 13+ says status 'denied' (canAskAgain true) before the first request, so the status
    // alone cannot tell "never asked" from "said no": only canAskAgain can (owner 08-12-2026).
    const p = await Notifications.getPermissionsAsync();
    return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
  },
  async request() {
    if (Platform.OS === 'android') await makeChannels();
    const p = await Notifications.requestPermissionsAsync();
    return p.granted ? 'granted' : 'denied';
  },
  async token() {
    const t = await Notifications.getDevicePushTokenAsync();
    if (typeof t.data !== 'string') throw new Error('no device token');
    return Platform.OS === 'ios' ? t.data.toLowerCase() : t.data;
  },
  onTap(cb) {
    const s = Notifications.addNotificationResponseReceivedListener((r) => {
      const d = dataOf(r);
      if (d === null) return;
      cb(d);
      consumeLast();
    });
    return () => s.remove();
  },
  async initialTap() {
    const d = dataOf(await Notifications.getLastNotificationResponseAsync());
    // iPhone keeps the last response in memory until told to forget it: it is handed over once.
    if (d !== null) consumeLast();
    return d;
  },
  onReceive(cb) {
    const s = Notifications.addNotificationReceivedListener(() => cb());
    return () => s.remove();
  },
  async canAskAgain() {
    return (await Notifications.getPermissionsAsync()).canAskAgain;
  },
  async forget() {
    try {
      await Notifications.unregisterForNotificationsAsync();
    } catch {
      // never an error: the server still drops the row on log out, 90 days or a dead token
    }
  },
  async setBadge(n) {
    try {
      if (!this.capable() || !(await Notifications.getPermissionsAsync()).granted) return;
      await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(n)));
    } catch {
      // A badge is a nicety: never an error.
    }
  },
};
