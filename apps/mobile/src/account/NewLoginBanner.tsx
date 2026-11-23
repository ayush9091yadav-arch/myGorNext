import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { z } from 'zod';
import type { Me } from '@mygronext/shared';
import { ApiError, apiDelete, apiPost } from '../api/client';
import { fontFamily, r, t, TARGET } from '../theme';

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
    if (!(err instanceof ApiError && err.status === 404)) return NEW_LOGIN_FAILED;
  }
  await reload();
  return '';
}

/** The banner itself, without state, for tests. */
export function NewLoginBannerView({
  label,
  busy,
  error,
  onOut,
  onMe,
}: {
  label: string;
  busy: boolean;
  error: string;
  onOut: () => void;
  onMe: () => void;
}) {
  return (
    <View style={b.banner} accessibilityRole="alert">
      <Text style={b.text}>
        New login on <Text style={b.bold}>{label}</Text>.
      </Text>
      <View style={b.acts}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={onOut}
          style={b.out}
        >
          <Text style={b.outText}>Not you? Log it out</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onMe}
          style={b.me}
        >
          <Text style={b.meText}>It was me</Text>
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

/** "New login on <label>." until the partner answers it (or another device does). */
export function NewLoginBanner({
  device,
  reload,
}: {
  device: NonNullable<Me['newDevice']>;
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gone, setGone] = useState<string | null>(null);
  if (gone === device.id) return null;

  const act = async (answer: 'out' | 'me') => {
    if (busy) return;
    setBusy(true);
    setError('');
    const problem = await answerNewLogin(device.id, answer, reload);
    if (problem) setError(problem);
    else setGone(device.id);
    setBusy(false);
  };

  return (
    <NewLoginBannerView
      label={device.label}
      busy={busy}
      error={error}
      onOut={() => void act('out')}
      onMe={() => void act('me')}
    />
  );
}

const b = StyleSheet.create({
  banner: {
    gap: 8,
    margin: 8,
    padding: 12,
    borderRadius: r.card,
    borderWidth: 1,
    borderColor: t.noteEdge,
    backgroundColor: t.noteBg,
  },
  text: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
  bold: { fontFamily: fontFamily.semibold },
  acts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  out: {
    minHeight: TARGET,
    paddingHorizontal: 16,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    justifyContent: 'center',
  },
  outText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  me: { minHeight: TARGET, paddingHorizontal: 12, justifyContent: 'center' },
  meText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.amber800 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
