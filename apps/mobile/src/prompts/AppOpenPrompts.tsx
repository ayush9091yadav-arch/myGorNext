import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { Icon } from '../account/icons';
import { apiGet, apiPost } from '../api/client';
import { markPushAsked, pushAskDue, turnOn } from '../push/push';
import { SchemeThumb } from '../schemes/SchemePhotos';
import { fontFamily, r, t, TARGET } from '../theme';

/**
 * At most one prompt per app open (owner 04-12-2026). The JavaScript runs once per open, so the
 * gate is a module flag: a firm switch remounts Home but never asks again.
 */
const gate = createPopupGate();
/** Tests: a fresh app open. */
export const resetPromptGate = (): void => gate.reset();

/** The explainer, one screen (pure, for tests): what the notices are, then the system's box. */
export function PushAskView({
  busy,
  onAllow,
  onLater,
}: {
  busy: boolean;
  onAllow: () => void;
  onLater: () => void;
}) {
  return (
    <View style={s.full} accessibilityViewIsModal>
      <View style={s.ic}>
        <Icon name="bell" size={40} color={t.ink900} />
      </View>
      <Text style={s.title} accessibilityRole="header">
        {PUSH_ASK_WORDS.title}
      </Text>
      <Text style={s.body}>{PUSH_ASK_WORDS.body}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={onAllow}
        style={[s.btn, s.gold]}
      >
        <Text style={s.btnText}>{PUSH_ASK_WORDS.allow}</Text>
      </Pressable>
      <Text style={s.note}>{PUSH_ASK_WORDS.note}</Text>
      <Pressable accessibilityRole="button" onPress={onLater} style={s.later}>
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
    <View style={s.sheet} accessibilityViewIsModal>
      {popup.photo ? (
        <SchemeThumb photo={popup.photo} size="full" style={s.popPhoto} />
      ) : (
        <View style={s.popIc}>
          <Icon name="percent" size={26} color={t.ink900} />
        </View>
      )}
      <Text style={s.popTitle} accessibilityRole="header">
        {popup.title}
      </Text>
      <Text style={s.popBody}>{popup.body}</Text>
      <Pressable accessibilityRole="button" onPress={onOpen} style={[s.btn, s.gold]}>
        <Text style={s.btnText}>{SCHEME_WORDS.popupOpen}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onClose} style={[s.btn, s.white]}>
        <Text style={s.btnText}>{SCHEME_WORDS.popupClose}</Text>
      </Pressable>
    </View>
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
  me: Pick<Me, 'role' | 'features'>;
  onScheme: (code: string) => void;
}) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState<SchemePopup | null>(null);
  const may = maySeeSchemes(me.role);
  const pushOn = me.features.push;

  useEffect(() => {
    if (!gate.claim()) return;
    let live = true;
    void (async () => {
      const due = await pushAskDue({ push: pushOn });
      const plan = promptPlan({ pushAskDue: due, maySchemes: may });
      if (!live) return;
      if (plan === 'push_ask') {
        await markPushAsked();
        if (live) setAsk(true);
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

  const allow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await turnOn();
    } finally {
      setBusy(false);
      setAsk(false);
    }
  };
  const seen = (p: SchemePopup) => {
    setPopup(null);
    void apiPost(popupSeenPath(p.id), {}, z.unknown()).catch(() => undefined);
  };

  if (ask)
    return (
      <Modal visible animationType="fade" onRequestClose={() => setAsk(false)}>
        <PushAskView busy={busy} onAllow={() => void allow()} onLater={() => setAsk(false)} />
      </Modal>
    );
  if (popup !== null)
    return (
      <Modal visible transparent animationType="slide" onRequestClose={() => seen(popup)}>
        <View style={s.scrim}>
          <Pressable
            accessibilityLabel={SCHEME_WORDS.popupClose}
            style={s.fill}
            onPress={() => seen(popup)}
          />
          <SchemePopupView
            popup={popup}
            onOpen={() => {
              seen(popup);
              onScheme(popup.link.code);
            }}
            onClose={() => seen(popup)}
          />
        </View>
      </Modal>
    );
  return null;
}

const s = StyleSheet.create({
  full: {
    flex: 1,
    alignItems: 'stretch',
    justifyContent: 'center',
    gap: 14,
    padding: 28,
    backgroundColor: t.surface,
  },
  ic: {
    alignSelf: 'center',
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.amber100,
  },
  title: {
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    fontSize: 24,
    lineHeight: 30,
    color: t.ink900,
  },
  body: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 24,
    color: t.ink700,
  },
  note: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink600,
  },
  btn: {
    minHeight: TARGET + 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    paddingHorizontal: 20,
  },
  gold: { backgroundColor: t.amber500 },
  white: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.line300 },
  btnText: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  later: { minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  laterText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink700 },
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
    aspectRatio: 16 / 10,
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
