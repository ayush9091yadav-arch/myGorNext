import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../ui/Press';
import { z } from 'zod';
import {
  NEW_LOGIN_ABROAD,
  NEW_LOGIN_TOAST_MS,
  UNKNOWN_DEVICE,
  loginWhen,
  newLoginAlertOpen,
  type Me,
} from '@mygronext/shared';
import { ApiError, apiDelete, apiPost } from '../api/client';
import { fontFamily, r, t } from '../theme';
import { pressedFx } from '../ui/ds';
import { Icon } from './icons';

export const NEW_LOGIN_FAILED = 'That did not go through. Try again.';

/**
 * Answer the new-login alert (Ruling 216): "out" logs that device out (DELETE
 * /me/devices/:id), "me" acknowledges it (POST /me/devices/:id/ack); then `/me` is read again.
 * A 404 means the device is already gone (answered elsewhere): just read `/me` again. Returns
 * '' when done, else the words to show.
 */
export async function answerNewLogin(
  id: string,
  answer: 'out' | 'me',
  reload: () => Promise<void>,
): Promise<string> {
  try {
    if (answer === 'out') await apiDelete(`/me/devices/${id}`);
    else await apiPost(`/me/devices/${id}/ack`, {}, z.unknown());
  } catch (err) {
    // Ruling 514: abroad, "It was me" waits for India; logging the device out still works.
    if (err instanceof ApiError && err.code === 'region_blocked') return NEW_LOGIN_ABROAD;
    if (!(err instanceof ApiError && err.status === 404)) return NEW_LOGIN_FAILED;
  }
  await reload();
  return '';
}

/**
 * The banner itself, without state, for tests. Owner 11-12-2026 ("the color!!!"): the plain white
 * Home card with a hairline, a small devices icon, the words in ink and a muted time line; "It
 * was me" is the quiet white button and "Not you? Log it out" the red outline. No cream, no teal.
 */
export function NewLoginBannerView({
  label,
  at,
  busy,
  error,
  onOut,
  onMe,
}: {
  label: string;
  /** When the device signed in (ISO): the muted time line. */
  at?: string;
  busy: boolean;
  error: string;
  onOut: () => void;
  onMe: () => void;
}) {
  const when = at ? loginWhen(at) : null;
  return (
    <View style={b.banner} accessibilityRole="alert">
      <View style={b.top}>
        <View style={b.icon}>
          <Icon name="devices" size={20} color={t.ink700} />
        </View>
        <View style={b.words}>
          <Text style={b.text}>
            {/* Ruling 511: the API names a device from its user agent; the app's own (okhttp,
                CFNetwork) names nothing, so "Unknown device" reads as another device */}
            New login on{' '}
            <Text style={b.bold}>{label === UNKNOWN_DEVICE ? 'another device' : label}</Text>.
          </Text>
          {when && <Text style={b.when}>{when}</Text>}
        </View>
      </View>
      <View style={b.acts}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={4}
          onPress={onMe}
          style={({ pressed }) => [b.me, pressed && pressedFx]}
        >
          <Text style={b.meText}>It was me</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          hitSlop={4}
          onPress={onOut}
          style={({ pressed }) => [b.out, pressed && pressedFx]}
        >
          <Text style={b.outText}>Not you? Log it out</Text>
        </Pressable>
      </View>
      {error !== '' && (
        <Text style={b.bad} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

/**
 * Ruling 555 (owner 11-12-2026): "New login on <label>." is a notice shown once for about 8 s
 * (top on iOS, bottom on Android), with both actions; then it goes away by itself and the server
 * marks it seen (POST /me/devices/:id/seen). Touching it pauses the timer. The device stays in
 * You > Devices.
 */
export function NewLoginBanner({
  device,
  reload,
}: {
  device: NonNullable<Me['newDevice']>;
  reload: () => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gone, setGone] = useState<string | null>(null);
  const [touching, setTouching] = useState(false);
  const hidden = gone === device.id || !newLoginAlertOpen(device.at);

  useEffect(() => {
    if (hidden || touching || busy || error !== '') return;
    const timer = setTimeout(() => {
      setGone(device.id);
      void apiPost(`/me/devices/${device.id}/seen`, {}, z.unknown()).catch(() => undefined);
    }, NEW_LOGIN_TOAST_MS);
    return () => clearTimeout(timer);
  }, [hidden, touching, busy, error, device.id]);

  if (hidden) return null;

  const act = async (answer: 'out' | 'me') => {
    if (busy) return;
    setBusy(true);
    setError('');
    const problem = await answerNewLogin(device.id, answer, reload);
    if (problem) setError(problem);
    else setGone(device.id);
    setBusy(false);
  };

  const place = Platform.OS === 'ios' ? { top: insets.top + 8 } : { bottom: insets.bottom + 72 };
  return (
    <View
      style={[b.toast, place]}
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
    >
      <NewLoginBannerView
        label={device.label}
        at={device.at}
        busy={busy}
        error={error}
        onOut={() => void act('out')}
        onMe={() => void act('me')}
      />
    </View>
  );
}

const b = StyleSheet.create({
  toast: { position: 'absolute', left: 0, right: 0, zIndex: 50, elevation: 8 },
  banner: {
    gap: 10,
    marginHorizontal: 6,
    marginVertical: 6,
    padding: 12,
    borderRadius: r.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  icon: { paddingTop: 1 },
  words: { flex: 1, gap: 2 },
  text: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.ink900 },
  bold: { fontFamily: fontFamily.semibold },
  when: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  acts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingLeft: 30 },
  // Ruling 511: 36 pt buttons with a 4 pt hit slop (44 pt to touch) keep the banner short on a phone
  me: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
    justifyContent: 'center',
  },
  meText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  out: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.red700,
    backgroundColor: t.cardBg,
    justifyContent: 'center',
  },
  outText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.red700 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
