import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  DEFAULT_QUIET,
  NOTIFY_CATEGORY_LABELS,
  NotifyPrefsResponse,
  type NotifyCategory,
  type QuietHours,
} from '@mygronext/shared';
import { apiGet, apiPut } from '../api/client';
import { fontFamily, t } from '../theme';
import { Chip, Pill, SectionHeader, Sheet } from './ui';

/*
 * Ruling 197: the one account file that names WhatsApp. It is rendered only when the API reports
 * `features.messages` (NOTIFY_MESSAGES_ENABLED, refused while PILOT_READ_ONLY), so the read-only
 * pilot never shows it (Ruling 58 still holds there). The wording test checks every other rule.
 */
/** Message alert settings, only when the API says message alerts are on (never the pilot). */
export function MessageSettings() {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [cats, setCats] = useState<NotifyCategory[]>([]);
  const [on, setOn] = useState<NotifyCategory[]>([]);
  const [quiet, setQuiet] = useState<QuietHours | null>(DEFAULT_QUIET);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    apiGet('/notifications/prefs', NotifyPrefsResponse).then(
      (x) => {
        if (!live) return;
        setCats(x.data.categories);
        setOn(x.data.on);
        setQuiet(x.data.quiet);
        setState('ok');
      },
      () => live && setState('error'),
    );
    return () => {
      live = false;
    };
  }, []);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiPut(
        '/notifications/prefs',
        { on: cats.filter((c) => on.includes(c)), quiet },
        NotifyPrefsResponse,
      );
      setMsg({ ok: true, text: 'Saved.' });
    } catch {
      setMsg({ ok: false, text: 'Your settings were not saved. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label="WhatsApp messages">
      <SectionHeader title="WhatsApp messages" />
      {state === 'loading' ? (
        <Text style={n.meta}>Loading…</Text>
      ) : state === 'error' ? (
        <Text style={n.meta}>Your message settings did not load. Try again later.</Text>
      ) : (
        <View style={n.settings}>
          <Text style={n.body}>
            We send a short WhatsApp message for the groups you choose. It names the document or the
            brand and a date, never an amount. Reply STOP to stop them.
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
          <Chip
            label={
              quiet
                ? `Quiet hours ${quiet.from} to ${quiet.to} (India time)`
                : 'Quiet hours off: messages come at any time'
            }
            on={quiet !== null}
            onPress={() => setQuiet((q) => (q ? null : DEFAULT_QUIET))}
          />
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

const n = StyleSheet.create({
  body: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  settings: { gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  good: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  bad: { fontFamily: fontFamily.medium, fontSize: 14, color: t.red700 },
});
