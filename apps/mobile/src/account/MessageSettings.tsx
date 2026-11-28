import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  DEFAULT_QUIET,
  NOTIFY_CATEGORY_LABELS,
  NotifyPrefsResponse,
  PUSH_AMOUNTS_WORDS,
  type NotifyCategory,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPut } from '../api/client';
import { PushSwitch } from '../push/PushSwitch';
import { fontFamily, r, t, TARGET } from '../theme';
import { Chip, Pill, SectionHeader, Sheet } from './ui';
import { SkeletonListRows } from '../ui/Skeleton';

/*
 * Ruling 197: the one account file that names WhatsApp, and only while the API reports
 * `features.messages` (NOTIFY_MESSAGES_ENABLED, refused while PILOT_READ_ONLY), so the read-only
 * pilot never shows those words (Ruling 58 still holds there). Plan 15: the section is the
 * Alerts settings, also shown when push is offered (Rulings 315, 318). The wording test checks
 * every other rule.
 */
/** Stable props for the switch (its effect keys on them). */
const PUSH_ON = { push: true } as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A typed time as the number pad types it: digits only, the colon put in (HH:MM). */
export function maskHhmm(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}

/** Why the quiet hours cannot be saved ('' when they can), as the web says it (Ruling 218). */
export function quietProblem(on: boolean, from: string, to: string): string {
  if (!on) return '';
  if (!HHMM.test(from) || !HHMM.test(to)) return 'Enter the times as HH:MM, from 00:00 to 23:59.';
  if (from === to) return 'Quiet hours need a start and an end that are not the same.';
  return '';
}

/** The quiet-hours chip's words, for both channels (pure, for tests). */
export const quietLabel = (on: boolean) =>
  on
    ? 'Quiet hours (India time): alerts wait until they end'
    : 'Quiet hours off: alerts come at any time';

/**
 * The Alerts settings, when message alerts are on or push is offered: the phone's push switch,
 * the groups ("Tell me about"), and the quiet hours on or off with their start and end typed as
 * HH:MM (India time). A 404 (push offered only to the web) shows nothing.
 */
export function MessageSettings({ messages, push }: { messages: boolean; push: boolean }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error' | 'none'>('loading');
  const [cats, setCats] = useState<NotifyCategory[]>([]);
  const [on, setOn] = useState<NotifyCategory[]>([]);
  const [quietOn, setQuietOn] = useState(true);
  const [from, setFrom] = useState(DEFAULT_QUIET.from);
  const [to, setTo] = useState(DEFAULT_QUIET.to);
  // Ruling 457: null while the API does not offer the switch.
  const [amounts, setAmounts] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    apiGet('/notifications/prefs', NotifyPrefsResponse).then(
      (x) => {
        if (!live) return;
        setCats(x.data.categories);
        setOn(x.data.on);
        setAmounts(x.data.amounts ?? null);
        setQuietOn(x.data.quiet !== null);
        if (x.data.quiet) {
          setFrom(x.data.quiet.from);
          setTo(x.data.quiet.to);
        }
        setState('ok');
      },
      (err: unknown) =>
        live && setState(err instanceof ApiError && err.status === 404 ? 'none' : 'error'),
    );
    return () => {
      live = false;
    };
  }, []);

  const save = async () => {
    if (busy) return;
    const problem = quietProblem(quietOn, from, to);
    if (problem) {
      setMsg({ ok: false, text: problem });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await apiPut(
        '/notifications/prefs',
        {
          on: cats.filter((c) => on.includes(c)),
          quiet: quietOn ? { from, to } : null,
          ...(amounts !== null && { amounts }),
        },
        NotifyPrefsResponse,
      );
      setMsg({ ok: true, text: 'Saved.' });
    } catch {
      setMsg({ ok: false, text: 'Your settings were not saved. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  if (state === 'none') return null;
  return (
    <Sheet label="Alerts">
      <SectionHeader title="Alerts" />
      {state === 'loading' ? (
        <SkeletonListRows rows={3} thumb={false} />
      ) : state === 'error' ? (
        <Text style={n.meta}>Your alert settings did not load. Try again later.</Text>
      ) : (
        <View style={n.settings}>
          {push && <PushSwitch features={PUSH_ON} />}
          {messages && (
            <Text style={n.body}>
              We send a short WhatsApp message for the groups you choose. It names the document or
              the brand and a date, never an amount. Reply STOP to stop them.
            </Text>
          )}
          <Text style={n.legend} accessibilityRole="header">
            Tell me about
          </Text>
          <View style={n.chips}>
            {cats.map((c) => (
              <Chip
                key={c}
                label={NOTIFY_CATEGORY_LABELS[c]}
                on={on.includes(c)}
                onPress={() => setOn((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]))}
              />
            ))}
          </View>
          {amounts !== null && <AmountsSwitch value={amounts} onChange={setAmounts} />}
          <Chip label={quietLabel(quietOn)} on={quietOn} onPress={() => setQuietOn((x) => !x)} />
          {quietOn && (
            <QuietTimes
              from={from}
              to={to}
              onFrom={(x) => setFrom(maskHhmm(x))}
              onTo={(x) => setTo(maskHhmm(x))}
            />
          )}
          {msg && (
            <Text
              style={msg.ok ? n.good : n.bad}
              accessibilityRole={msg.ok ? undefined : 'alert'}
              accessibilityLiveRegion="polite"
            >
              {msg.text}
            </Text>
          )}
          <Pill label="Save" onPress={() => void save()} busy={busy} />
        </View>
      )}
    </Sheet>
  );
}

/** Ruling 457: "Show amounts in notifications", off by default. Pure, for tests. */
export function AmountsSwitch({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={n.amountsRow}>
      <View style={n.amountsText}>
        <Text style={n.amountsLabel}>{PUSH_AMOUNTS_WORDS.label}</Text>
        <Text style={n.meta}>{PUSH_AMOUNTS_WORDS.hint}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityRole="switch"
        accessibilityLabel={PUSH_AMOUNTS_WORDS.label}
        accessibilityState={{ checked: value }}
        trackColor={{ false: t.line300, true: t.amber500 }}
        thumbColor={t.surface}
      />
    </View>
  );
}

/** The quiet hours' start and end, typed as HH:MM on the number pad. Pure, for tests. */
export function QuietTimes({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  return (
    <View style={n.times}>
      {(
        [
          ['From', from, onFrom],
          ['To', to, onTo],
        ] as const
      ).map(([label, value, set]) => (
        <View key={label} style={n.time}>
          <Text style={n.timeLabel}>{label}</Text>
          <TextInput
            value={value}
            onChangeText={set}
            keyboardType="number-pad"
            placeholder="HH:MM"
            placeholderTextColor={t.ink500}
            maxLength={5}
            accessibilityLabel={`Quiet hours ${label.toLowerCase()}, HH:MM`}
            style={n.input}
          />
        </View>
      ))}
    </View>
  );
}

const n = StyleSheet.create({
  amountsRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TARGET },
  amountsText: { flex: 1, gap: 2 },
  amountsLabel: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  times: { flexDirection: 'row', gap: 12 },
  time: { flex: 1, gap: 4 },
  timeLabel: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  input: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  body: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  legend: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink700 },
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  settings: { gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  good: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
