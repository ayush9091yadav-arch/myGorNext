import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { NOTIFICATIONS_OFF_WORDS } from '@mygronext/shared';
import { fontFamily, t, TARGET } from '../theme';
import { canAskAgain, loadPush, turnOn, type PushSwitchState } from './push';
import { pressedFx } from '../ui/ds';

/** The line as drawn (pure, for tests): "Notifications are off on this phone - Turn on". */
export function PushOffView({
  label,
  failed,
  busy,
  onPress,
}: {
  /** "Turn on" (the system will ask) or "Open settings" (the system will not ask again). */
  label: string;
  failed: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <View style={p.wrap}>
      <Text style={p.text} accessibilityRole="text">
        {NOTIFICATIONS_OFF_WORDS.phone}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [p.btn, pressed && pressedFx]}
      >
        <Text style={p.btnText}>{label}</Text>
      </Pressable>
      {failed && (
        <Text style={p.bad} accessibilityRole="alert">
          {NOTIFICATIONS_OFF_WORDS.failed}
        </Text>
      )}
    </View>
  );
}

/**
 * Owner 04-12-2026: the partner has no notification settings. This one line shows only while the
 * phone's permission is off (or this phone is not registered): "Notifications are off on this
 * phone - Turn on". Turn on asks the system, or opens the phone's settings when it will not ask
 * again. Nothing while they are on, or when this build cannot get them.
 */
export function PushOffLine({ features }: { features: { push: boolean } }) {
  const [state, setState] = useState<PushSwitchState | 'loading'>('loading');
  const [mode, setMode] = useState<'live' | 'fake'>('live');
  const [askable, setAskable] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void loadPush(features).then(async (r) => {
      if (!live) return;
      setState(r.state);
      setMode(r.mode);
      if (r.state === 'blocked') setAskable(await canAskAgain(r.mode));
    });
    return () => {
      live = false;
    };
  }, [features]);

  if (state !== 'off' && state !== 'blocked') return null;

  const press = async () => {
    if (busy) return;
    if (state === 'blocked' && !askable) {
      void Linking.openSettings();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const r = await turnOn();
      if (r === 'on') setState('on');
      else if (r === 'blocked') {
        setState('blocked');
        setAskable(await canAskAgain(mode));
      } else setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PushOffView
      label={
        state === 'blocked' && !askable
          ? NOTIFICATIONS_OFF_WORDS.settings
          : NOTIFICATIONS_OFF_WORDS.turnOn
      }
      failed={failed}
      busy={busy}
      onPress={() => void press()}
    />
  );
}

const p = StyleSheet.create({
  wrap: { gap: 4, paddingHorizontal: 16, paddingVertical: 8 },
  text: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  btn: { alignSelf: 'flex-start', minHeight: TARGET, justifyContent: 'center' },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.amber800 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
