import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { PushData } from '@mygronext/shared';
import { Platform } from 'react-native';

/**
 * The only importer of expo-notifications (plan 15). Push uses the native token of the phone:
 * the FCM registration token on Android and the APNs device token on iPhone (Ruling 328).
 */
export interface AppPushProvider {
  /** True when this build can do push (extra.push) on a phone. */
  capable(): boolean;
  permission(): Promise<'granted' | 'denied' | 'undetermined'>;
  /** Creates the Android channel 'alerts' first. */
  request(): Promise<'granted' | 'denied'>;
  /** The native token: FCM on Android, APNs (lowercase hex) on iPhone. */
  token(): Promise<string>;
  onTap(cb: (d: PushData) => void): () => void;
  /** The tap that started the app. */
  initialTap(): Promise<PushData | null>;
  /** A push while the app is in front: refresh the bell. */
  onReceive(cb: () => void): () => void;
  canAskAgain(): Promise<boolean>;
}

/** Ruling 320: a push while the app is in front shows no banner, plays no sound, sets no badge. */
Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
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

const dataOf = (r: Notifications.NotificationResponse | null): PushData | null =>
  r === null ? null : tapData(r.notification.request.content.data);

export const realProvider: AppPushProvider = {
  capable() {
    const extra = Constants.expoConfig?.extra as { push?: unknown } | undefined;
    return extra?.push === true && (Platform.OS === 'ios' || Platform.OS === 'android');
  },
  async permission() {
    const p = await Notifications.getPermissionsAsync();
    return p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';
  },
  async request() {
    if (Platform.OS === 'android')
      await Notifications.setNotificationChannelAsync('alerts', {
        name: 'Alerts',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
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
      if (d !== null) cb(d);
    });
    return () => s.remove();
  },
  async initialTap() {
    return dataOf(await Notifications.getLastNotificationResponseAsync());
  },
  onReceive(cb) {
    const s = Notifications.addNotificationReceivedListener(() => cb());
    return () => s.remove();
  },
  async canAskAgain() {
    return (await Notifications.getPermissionsAsync()).canAskAgain;
  },
};
