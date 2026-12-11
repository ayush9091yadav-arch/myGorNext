import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { type Me, PUSH_REMINDER_WORDS } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { az } from '../amazon';
import { fontFamily, lift, r, t } from '../theme';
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
import { pressedFx } from '../ui/ds';

/** The reminder as drawn (pure, for tests). Owner 08-12-2026 look: white card, round bell, yellow pill. */
export function PushReminderView({
  declined,
  failed,
  busy,
  onTurnOn,
  onNotNow,
  surface,
}: {
  /** The phone said no before and will not ask again: "Open Settings" instead of "Turn on". */
  declined: boolean;
  failed: boolean;
  busy: boolean;
  onTurnOn: () => void;
  onNotNow: () => void;
  surface: ReminderSurface;
}) {
  return (
    <View
      style={p.card}
      accessibilityLabel={surface === 'home' ? 'Notifications reminder' : 'Turn on notifications'}
    >
      <View style={p.row}>
        <View style={p.ic} importantForAccessibility="no-hide-descendants">
          <Icon name="bell" size={20} color={t.amber800} />
        </View>
        <View style={p.col}>
          <Text style={p.title}>{PUSH_REMINDER_WORDS.title}</Text>
          <Text style={p.sub}>
            {declined ? PUSH_REMINDER_WORDS.declined : PUSH_REMINDER_WORDS.never}
          </Text>
        </View>
      </View>
      <View style={p.under}>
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
            style={({ pressed }) => [p.gold, pressed && pressedFx]}
          >
            <Text style={p.goldText}>
              {declined ? PUSH_REMINDER_WORDS.settings : PUSH_REMINDER_WORDS.turnOn}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onNotNow}
            style={({ pressed }) => [p.later, pressed && pressedFx]}
          >
            <Text style={p.laterText}>{PUSH_REMINDER_WORDS.notNow}</Text>
          </Pressable>
        </View>
      </View>
    </View>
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
      declined={push === 'blocked' && !askable}
      failed={failed}
      busy={busy}
      onTurnOn={() => void press()}
      onNotNow={() => void dismissReminder(surface).then(setState)}
    />
  );
}

/** Left edge of the text column: the 40 icon plus the 12 gap (the actions line up under the text). */
const TEXT_INSET = 52;

const p = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginVertical: 6,
    padding: 16,
    borderRadius: 12,
    backgroundColor: t.cardBg,
    ...lift,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  ic: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
  },
  col: { flex: 1 },
  title: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  sub: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: '#565959',
  },
  under: { marginTop: 14, paddingLeft: TEXT_INSET },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  gold: {
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: '#FCD200',
    paddingHorizontal: 18,
    backgroundColor: t.btnPrimary,
  },
  goldText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  later: { minHeight: 38, justifyContent: 'center' },
  laterText: { fontFamily: fontFamily.medium, fontSize: 14, color: az.link },
  bad: { marginBottom: 8, fontFamily: fontFamily.medium, fontSize: 13, color: t.red700 },
});
