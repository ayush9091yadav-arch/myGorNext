import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { BRAND } from '@mygronext/shared';
import { fontFamily, t, TARGET } from '../theme';
import { canAskAgain, loadPush, turnOff, turnOn, type PushSwitchState } from './push';

export type PushNote = 'blocked' | 'failed' | null;

export const PUSH_WORDS = {
  label: 'Notifications on this phone',
  help: 'A short notice on this device when something new arrives. It names the document, the order or the brand, never an amount.',
  blocked: `Notifications are off for ${BRAND.name} in your phone's settings.`,
  failed: 'That did not go through. Try again.',
  settings: 'Open settings',
} as const;

/** The switch row as drawn (pure, for tests). */
export function PushSwitchView({
  on,
  busy,
  note,
  showSettings,
  onToggle,
  onOpenSettings,
}: {
  on: boolean;
  busy: boolean;
  note: PushNote;
  showSettings: boolean;
  onToggle: (v: boolean) => void;
  onOpenSettings: () => void;
}) {
  return (
    <View style={p.wrap}>
      <View style={p.row}>
        <View style={p.grow}>
          <Text style={p.label}>{PUSH_WORDS.label}</Text>
          <Text style={p.help}>{PUSH_WORDS.help}</Text>
        </View>
        <Switch
          value={on}
          disabled={busy}
          onValueChange={onToggle}
          accessibilityRole="switch"
          accessibilityLabel={PUSH_WORDS.label}
          accessibilityState={{ checked: on, disabled: busy }}
          trackColor={{ false: t.line300, true: t.amber500 }}
          thumbColor={t.surface}
        />
      </View>
      {note !== null && (
        <Text
          style={note === 'failed' ? p.bad : p.note}
          accessibilityRole={note === 'failed' ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
        >
          {PUSH_WORDS[note]}
        </Text>
      )}
      {note === 'blocked' && showSettings && (
        <Pressable accessibilityRole="button" onPress={onOpenSettings} style={p.settings}>
          <Text style={p.settingsText}>{PUSH_WORDS.settings}</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Plan 15 (Rulings 315, 319): push on this phone. Hidden while push is not offered or this build
 * cannot do it; the phone is asked only when it is turned on.
 */
export function PushSwitch({ features }: { features: { push: boolean } }) {
  const [state, setState] = useState<PushSwitchState | 'loading'>('loading');
  const [mode, setMode] = useState<'live' | 'fake'>('live');
  const [note, setNote] = useState<PushNote>(null);
  const [busy, setBusy] = useState(false);
  const [askable, setAskable] = useState(true);

  useEffect(() => {
    let live = true;
    void loadPush(features).then(async (r) => {
      if (!live) return;
      setState(r.state);
      setMode(r.mode);
      if (r.state === 'blocked') {
        setNote('blocked');
        setAskable(await canAskAgain(r.mode));
      }
    });
    return () => {
      live = false;
    };
  }, [features]);

  if (state === 'loading' || state === 'hidden') return null;

  const toggle = async (want: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      if (want) {
        const r = await turnOn();
        if (r === 'on') setState('on');
        else if (r === 'blocked') {
          setState('blocked');
          setNote('blocked');
          setAskable(await canAskAgain(mode));
        } else setNote('failed');
      } else if (await turnOff()) setState('off');
      else setNote('failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PushSwitchView
      on={state === 'on'}
      busy={busy}
      note={note}
      showSettings={!askable}
      onToggle={(v) => void toggle(v)}
      onOpenSettings={() => void Linking.openSettings()}
    />
  );
}

const p = StyleSheet.create({
  wrap: { gap: 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: t.line200 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TARGET },
  grow: { flex: 1, gap: 2 },
  label: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  help: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  note: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20, color: t.ink900 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
  settings: { alignSelf: 'flex-start', minHeight: TARGET, justifyContent: 'center' },
  settingsText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.amber800 },
});
