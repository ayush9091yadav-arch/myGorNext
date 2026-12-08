import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { type Me, PUSH_REMINDER_WORDS } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Sheet } from '../account/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { canAskAgain, loadPush, turnOn, type PushSwitchState } from './push';
import {
  dismissReminder,
  EMPTY_REMINDER,
  loadReminderState,
  reminderSessionOk,
  reminderVisible,
  type ReminderState,
  type ReminderSurface,
} from './reminder';

/** The reminder as drawn (pure, for tests). */
export function PushReminderView({
  label,
  failed,
  busy,
  onTurnOn,
  onNotNow,
  surface,
}: {
  /** "Turn on" (the system will ask) or "Open settings" (the system will not ask again). */
  label: string;
  failed: boolean;
  busy: boolean;
  onTurnOn: () => void;
  onNotNow: () => void;
  surface: ReminderSurface;
}) {
  return (
    <Sheet label={surface === 'home' ? 'Notifications reminder' : 'Turn on notifications'}>
      <View style={p.row}>
        <View style={p.ic} importantForAccessibility="no-hide-descendants">
          <Icon name="bell" size={20} color={t.ink900} />
        </View>
        <Text style={p.text}>{PUSH_REMINDER_WORDS.title}</Text>
      </View>
      {failed && (
        <Text style={p.bad} accessibilityRole="alert">
          {PUSH_REMINDER_WORDS.failed}
        </Text>
      )}
      <View style={p.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={onTurnOn}
          style={p.gold}
        >
          <Text style={p.goldText}>{label}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onNotNow} style={p.later}>
          <Text style={p.laterText}>{PUSH_REMINDER_WORDS.notNow}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

/**
 * The reminder (owner 08-12-2026): shown only while push is on at the server, this build can do
 * push and this phone is not registered, and the rules in reminder.ts allow it. "Turn on" does
 * what the existing switch does: asks the system, or opens the phone's settings when the system
 * will not ask again. "Not now" hides it for 14 days. Nothing shows while loading or on a failed
 * read.
 */
export function PushReminder({
  surface,
  me,
  features,
}: {
  surface: ReminderSurface;
  me: Pick<Me, 'brandView'>;
  features: { push: boolean };
}) {
  const [push, setPush] = useState<PushSwitchState | 'loading'>('loading');
  const [mode, setMode] = useState<'live' | 'fake'>('live');
  const [askable, setAskable] = useState(true);
  const [state, setState] = useState<ReminderState>(EMPTY_REMINDER);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([loadPush(features), loadReminderState()]).then(async ([r, saved]) => {
      if (!live) return;
      setPush(r.state);
      setMode(r.mode);
      setState(saved);
      if (r.state === 'blocked') setAskable(await canAskAgain(r.mode));
    });
    return () => {
      live = false;
    };
  }, [features]);

  if (!reminderVisible({ surface, push, sessionOk: reminderSessionOk(me), state, now: Date.now() }))
    return null;

  const press = async () => {
    if (busy) return;
    if (push === 'blocked' && !askable) {
      void Linking.openSettings();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const res = await turnOn();
      if (res === 'on') setPush('on');
      else if (res === 'blocked') {
        setPush('blocked');
        setAskable(await canAskAgain(mode));
      } else setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PushReminderView
      surface={surface}
      label={
        push === 'blocked' && !askable ? PUSH_REMINDER_WORDS.settings : PUSH_REMINDER_WORDS.turnOn
      }
      failed={failed}
      busy={busy}
      onTurnOn={() => void press()}
      onNotNow={() => void dismissReminder(surface).then(setState)}
    />
  );
}

const p = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ic: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
  },
  text: { flex: 1, fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 21, color: t.ink900 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  gold: {
    minHeight: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    paddingHorizontal: 20,
    backgroundColor: t.amber500,
  },
  goldText: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  later: { minHeight: TARGET, justifyContent: 'center', paddingHorizontal: 8 },
  laterText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink700 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
