import { useEffect, useState } from 'react';
import { AppState, Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { SheetModal, SheetOutside, SheetPanel, SheetPresence, SheetScrim } from '../ui/Sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  PUSH_ASK_WORDS,
  SCHEME_WORDS,
  SchemePopupsResponse,
  createPopupGate,
  maySeeSchemes,
  popupSeenPath,
  promptPlan,
  type Me,
  type SchemePopup,
} from '@mygronext/shared';
import { z } from 'zod';
import { Icon, type IconName } from '../account/icons';
import { apiGet, apiPost } from '../api/client';
import { recordAskDismissed } from '../push/ask-schedule';
import { canAskAgain, loadPush, markPushAsked, pushAskDue, syncPush, turnOn } from '../push/push';
import { reminderSessionOk } from '../push/reminder';
import { SchemeThumb } from '../schemes/SchemePhotos';
import { az } from '../amazon';
import { fontFamily, r, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/**
 * At most one prompt per app open (owner 04-12-2026). The JavaScript runs once per open, so the
 * gate is a module flag: a firm switch remounts Home but never asks again.
 */
const gate = createPopupGate();
/** Tests: a fresh app open. */
export const resetPromptGate = (): void => gate.reset();

/**
 * The full-screen notification ask (owner 08-12-2026), pure for tests: a big bell, what the
 * notices are, a yellow button ("Turn on notifications", or "Open Settings" when the system will
 * not ask again) and a teal "Not now". The cross at the top right is "Not now" too.
 */
export function PushAskView({
  storeName,
  settings,
  busy,
  onAllow,
  onLater,
}: {
  storeName: string;
  /** The system will not ask again: the button opens the phone's Settings. */
  settings: boolean;
  busy: boolean;
  onAllow: () => void;
  onLater: () => void;
}) {
  const insets = useSafeAreaInsets();
  const rows: { icon: IconName; text: string }[] = [
    { icon: 'box', text: PUSH_ASK_WORDS.rowOrders },
    { icon: 'percent', text: PUSH_ASK_WORDS.rowOffers },
    { icon: 'rupee', text: PUSH_ASK_WORDS.rowPayments },
  ];
  return (
    <View
      style={[s.full, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20 }]}
      accessibilityViewIsModal
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={PUSH_ASK_WORDS.later}
        onPress={onLater}
        style={({ pressed }) => [s.cross, pressed && pressedFx]}
      >
        <Icon name="close" size={22} color={t.ink900} />
      </Pressable>
      <View style={s.mid}>
        <View style={s.ic} importantForAccessibility="no-hide-descendants">
          <Icon name="bell" size={72} color={t.amber800} />
        </View>
        <Text style={s.title} accessibilityRole="header">
          {PUSH_ASK_WORDS.title}
        </Text>
        <Text style={s.body}>{`${PUSH_ASK_WORDS.subFor} ${storeName}`}</Text>
        <View style={s.rows}>
          {rows.map((row) => (
            <View key={row.text} style={s.rowLine}>
              <View style={s.rowIc} importantForAccessibility="no-hide-descendants">
                <Icon name={row.icon} size={22} color={t.ink900} />
              </View>
              <Text style={s.rowText}>{row.text}</Text>
            </View>
          ))}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={onAllow}
        style={({ pressed }) => [s.yellow, pressed && pressedFx]}
      >
        <Text style={s.btnText}>{settings ? PUSH_ASK_WORDS.settings : PUSH_ASK_WORDS.allow}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onLater}
        style={({ pressed }) => [s.later, pressed && pressedFx]}
      >
        <Text style={s.laterText}>{PUSH_ASK_WORDS.later}</Text>
      </Pressable>
    </View>
  );
}

/** The scheme pop-up as drawn (pure, for tests). */
export function SchemePopupView({
  popup,
  onOpen,
  onClose,
}: {
  popup: SchemePopup;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <SheetPanel style={s.sheet} onClose={onClose} accessibilityViewIsModal>
      {popup.photo ? (
        <SchemeThumb photo={popup.photo} size="full" fit style={s.popPhoto} />
      ) : (
        <View style={s.popIc}>
          <Icon name="percent" size={26} color={t.ink900} />
        </View>
      )}
      <Text style={s.popTitle} accessibilityRole="header">
        {popup.title}
      </Text>
      <Text style={s.popBody}>{popup.body}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [s.btn, s.gold, pressed && pressedFx]}
      >
        <Text style={s.btnText}>{SCHEME_WORDS.popupOpen}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={({ pressed }) => [s.btn, s.white, pressed && pressedFx]}
      >
        <Text style={s.btnText}>{SCHEME_WORDS.popupClose}</Text>
      </Pressable>
    </SheetPanel>
  );
}

/**
 * On the signed-in Home: the notification explainer on the first open on a phone, else the one
 * pending scheme pop-up. Dismissing marks it seen; the button opens the scheme.
 */
export function AppOpenPrompts({
  me,
  onScheme,
}: {
  me: Pick<Me, 'role' | 'features' | 'firm'> & Parameters<typeof reminderSessionOk>[0];
  onScheme: (code: string) => void;
}) {
  const [ask, setAsk] = useState(false);
  /** The system will not ask again: the button opens the phone's Settings. */
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState<SchemePopup | null>(null);
  const may = maySeeSchemes(me.role);
  const pushOn = me.features.push;

  useEffect(() => {
    if (!gate.claim()) return;
    let live = true;
    void (async () => {
      const due = await pushAskDue({ push: pushOn }, reminderSessionOk(me));
      const plan = promptPlan({ pushAskDue: due, maySchemes: may });
      if (!live) return;
      if (plan === 'push_ask') {
        const st = await loadPush({ push: pushOn });
        const noMore = st.state === 'blocked' && !(await canAskAgain(st.mode));
        if (!live) return;
        await markPushAsked();
        setSettings(noMore);
        setAsk(true);
      } else if (plan === 'scheme_popup') {
        try {
          const r = await apiGet('/schemes/popups', SchemePopupsResponse);
          if (live) setPopup(r.data.popup);
        } catch {
          // a pop-up is a nicety: never an error
        }
      }
    })();
    return () => {
      live = false;
    };
    // once per open: the gate decides
  }, []);

  // Back from the phone's Settings: read the permission again and register at once.
  useEffect(() => {
    if (!ask) return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      void (async () => {
        await syncPush();
        if ((await loadPush({ push: pushOn })).state === 'on') setAsk(false);
      })();
    });
    return () => sub.remove();
  }, [ask, pushOn]);

  const allow = async () => {
    if (busy) return;
    if (settings) {
      void Linking.openSettings();
      return;
    }
    setBusy(true);
    try {
      // granted: registered; said no: the system will not ask again, and the ask is back after a day
      await turnOn();
      setAsk(false);
    } finally {
      setBusy(false);
    }
  };
  const later = () => {
    setAsk(false);
    void recordAskDismissed();
  };
  const seen = (p: SchemePopup) => {
    setPopup(null);
    void apiPost(popupSeenPath(p.id), {}, z.unknown()).catch(() => undefined);
  };

  if (ask)
    return (
      <Modal visible animationType="fade" onRequestClose={later}>
        <PushAskView
          storeName={me.firm.name}
          settings={settings}
          busy={busy}
          onAllow={() => void allow()}
          onLater={later}
        />
      </Modal>
    );
  // Ruling 553: every close of the pop-up (its buttons too) plays the sheet's exit
  return (
    <SheetPresence show={popup !== null}>
      {popup !== null && (
        <SheetModal onRequestClose={() => seen(popup)}>
          <SheetScrim style={s.scrim}>
            <SheetOutside
              accessibilityLabel={SCHEME_WORDS.popupClose}
              style={s.fill}
              onClose={() => seen(popup)}
            />
            <SchemePopupView
              popup={popup}
              onOpen={() => {
                seen(popup);
                onScheme(popup.link.code);
              }}
              onClose={() => seen(popup)}
            />
          </SheetScrim>
        </SheetModal>
      )}
    </SheetPresence>
  );
}

const s = StyleSheet.create({
  full: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    backgroundColor: t.cardBg,
  },
  cross: {
    alignSelf: 'flex-end',
    width: TARGET,
    height: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mid: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  ic: {
    width: 150,
    height: 150,
    borderRadius: 75,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
  },
  title: {
    marginTop: 10,
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    fontSize: 26,
    lineHeight: 32,
    color: t.ink900,
  },
  body: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 22,
    color: '#565959',
  },
  rows: { alignSelf: 'stretch', gap: 18, marginTop: 18, paddingHorizontal: 8 },
  rowLine: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  rowIc: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F0F2F2',
  },
  rowText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 22,
    color: t.ink900,
  },
  yellow: {
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: '#FCD200',
    backgroundColor: t.btnPrimary,
  },
  btn: {
    minHeight: TARGET + 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    paddingHorizontal: 20,
  },
  gold: { backgroundColor: t.btnPrimary },
  white: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.line300 },
  btnText: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  later: { minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  laterText: { fontFamily: fontFamily.medium, fontSize: 15, color: az.link },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.5)' },
  fill: { flex: 1 },
  sheet: {
    gap: 10,
    padding: 20,
    paddingBottom: 28,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: t.surface,
  },
  popIc: {
    alignSelf: 'center',
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
  },
  popPhoto: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 320,
    borderWidth: 1,
    borderColor: t.line300,
  },
  popTitle: {
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    fontSize: 20,
    lineHeight: 26,
    color: t.ink900,
  },
  popBody: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: t.ink700,
    marginBottom: 6,
  },
});
