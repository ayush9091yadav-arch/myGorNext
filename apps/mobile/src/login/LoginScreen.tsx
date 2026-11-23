import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  callUrl,
  PRIVACY_NOTICE,
  type FirmChoice,
  type LoginCompleteBody,
  type LoginWait,
} from '@mygronext/shared';
import { complete as completeLogin, resetFlow, type ScreenStep } from '../auth/login-api';
import { fontFamily, ink, TARGET } from '../theme';
import { Bar } from './Bar';
import { CodeStep } from './CodeStep';
import { DoneStep } from './DoneStep';
import { FirmStep } from './FirmStep';
import { Hero } from './Hero';
import { useEntrance, useReducedMotion } from './motion';
import { LockedStep } from './LockedStep';
import { completeFailure, INITIAL_LOGIN, loginReducer } from './logic';
import { PhoneStep } from './PhoneStep';
import { PrivacyStep } from './PrivacyStep';
import { TurnstileToken, type TurnstileHandle } from './TurnstileToken';

/** A step's content, rising in when it appears (the screen change; native driver). */
function Enter({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  const { opacity, translateY } = useEntrance(reduced);
  return <Animated.View style={{ opacity, transform: [{ translateY }] }}>{children}</Animated.View>;
}

/**
 * The partner sign-in, native (direction F): number → code → (privacy | firm) → done.
 * Tokens never reach these screens: login-api.ts puts them in the secure store.
 */
export function LoginScreen({ onSignedIn }: { onSignedIn(firm: FirmChoice): void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const side = width < 375 ? 16 : 20;
  const reduced = useReducedMotion();
  const turnstile = useRef<TurnstileHandle>(null);
  // Code I2: the transitions are logic.ts's loginReducer, tested without React Native.
  const [state, dispatch] = useReducer(loginReducer, INITIAL_LOGIN);
  const mobile = state.mobile;
  const [accepted, setAccepted] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [showPrivacy, setShowPrivacy] = useState(false);

  const [keyboardUp, setKeyboardUp] = useState(false);

  useEffect(() => () => resetFlow(), []);

  // Design C1: the hero gives its room to the sheet while the keyboard is up, so "Get code"
  // stays above the number pad (iOS's number pad has no return key).
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardUp(true),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardUp(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const next = useCallback((s: ScreenStep) => {
    setError('');
    dispatch({ type: 'step', step: s });
  }, []);

  const back = useCallback((hint?: string) => {
    resetFlow();
    dispatch(hint === undefined ? { type: 'back' } : { type: 'back', hint });
  }, []);
  const locked = useCallback(
    (wait: LoginWait, typed?: string) =>
      dispatch(
        typed === undefined
          ? { type: 'locked', wait, at: Date.now() }
          : { type: 'locked', wait, at: Date.now(), mobile: typed },
      ),
    [],
  );

  const complete = async (body: LoginCompleteBody) => {
    try {
      next(await completeLogin(body));
    } catch (err) {
      const f = completeFailure(err);
      if (f.kind === 'phone') back(f.hint);
      else setError(f.text);
    }
  };

  const firm = state.step === 'done' ? state.firm : null;
  const open = useCallback(() => {
    if (firm) onSignedIn(firm);
  }, [firm, onSignedIn]);

  let step: ReactNode;
  switch (state.step) {
    case 'phone':
      step = (
        <PhoneStep
          initialMobile={mobile}
          initialHint={state.hint}
          turnstile={turnstile}
          onSent={(m) => dispatch({ type: 'sent', mobile: m })}
          onLocked={locked}
        />
      );
      break;
    case 'code':
      step = (
        <CodeStep
          mobile={mobile}
          reduced={reduced}
          turnstile={turnstile}
          onBack={back}
          onStep={next}
          onLocked={locked}
        />
      );
      break;
    case 'locked':
      step = (
        <LockedStep
          wait={state.wait}
          until={state.until}
          onOther={() => dispatch({ type: 'other' })}
          onRetry={() => back()}
        />
      );
      break;
    case 'privacy':
      step = (
        <PrivacyStep
          privacy={state.privacy}
          error={error}
          onAccept={async (version) => {
            setAccepted(version);
            await complete({ acceptPrivacyVersion: version });
          }}
        />
      );
      break;
    case 'pick_firm':
      step = (
        <FirmStep
          firms={state.firms}
          error={error}
          onPick={(firmId) =>
            complete({ ...(accepted && { acceptPrivacyVersion: accepted }), firmId })
          }
        />
      );
      break;
    case 'done':
      step = <DoneStep firm={state.firm.name} reduced={reduced} onDone={open} />;
      break;
  }

  // `side`: the 20pt gutter, 16 on narrow phones (< 375pt).
  const content = (
    <Enter key={state.step} reduced={reduced}>
      {step}
    </Enter>
  );

  if (state.step === 'phone') {
    // Phones: the hero first, then the sheet over it (16pt overlap, 16 radius, soft shadow).
    return (
      <View style={s.black}>
        {/* Design I2: light clock and battery over the black hero; dark over the white sheet
            while the keyboard is up and the hero is collapsed (re-review R2). */}
        <StatusBar style={keyboardUp ? 'dark' : 'light'} />
        <KeyboardAvoidingView
          style={s.fill}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Design C1: the step scrolls, and taps reach "Get code" with the keyboard up. */}
          <ScrollView
            style={s.fill}
            contentContainerStyle={s.grow}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            bounces={false}
          >
            {/* Tapping the hero puts the keyboard away; it collapses while the keyboard is up. */}
            <Pressable
              accessible={false}
              onPress={Keyboard.dismiss}
              style={
                keyboardUp ? s.heroCollapsed : [s.fill, { minHeight: height <= 700 ? 240 : 280 }]
              }
            >
              {!keyboardUp && <Hero reduced={reduced} side={side} />}
            </Pressable>
            <View
              style={[
                s.sheet,
                // Full height under the status bar while the hero is collapsed.
                keyboardUp && s.sheetAlone,
                {
                  paddingTop: keyboardUp ? insets.top + 12 : side === 16 ? 20 : 24,
                  paddingBottom: 20 + insets.bottom,
                  paddingLeft: side + insets.left,
                  paddingRight: side + insets.right,
                },
              ]}
            >
              {content}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
        <TurnstileToken ref={turnstile} />
      </View>
    );
  }

  const year = new Date().getFullYear();
  return (
    <View style={s.white}>
      <StatusBar style="dark" />
      <Bar
        back={state.step === 'done' ? undefined : state.step === 'code' ? 'Change number' : 'Back'}
        onBack={() => back()}
      />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          style={s.fill}
          contentContainerStyle={[
            s.card,
            { paddingLeft: side + insets.left, paddingRight: side + insets.right },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {content}
          {showPrivacy && (
            <View style={s.notice} accessible>
              {PRIVACY_NOTICE.en.split('\n\n').map((p) => (
                <Text key={p} style={s.noticeText}>
                  {p}
                </Text>
              ))}
            </View>
          )}
          <View style={s.grow} />
          <View style={[s.foot, { paddingBottom: 20 + insets.bottom }]}>
            <View style={s.footLinks}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showPrivacy }}
                onPress={() => setShowPrivacy((v) => !v)}
                style={s.footLink}
              >
                <Text style={s.footText}>Privacy</Text>
              </Pressable>
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(callUrl())}
                style={s.footLink}
              >
                <Text style={[s.footText, s.footHelp]}>Help</Text>
              </Pressable>
            </View>
            <Text style={s.copy}>© {year} GroNext Future Private Limited</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <TurnstileToken ref={turnstile} />
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  black: { flex: 1, backgroundColor: ink.heroBg },
  white: { flex: 1, backgroundColor: ink.white },
  heroCollapsed: { height: 0 },
  sheetAlone: { flexGrow: 1, marginTop: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  sheet: {
    backgroundColor: ink.white,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    marginTop: -16,
    boxShadow: '0 -8px 24px rgba(0,0,0,0.18)',
  },
  card: { flexGrow: 1, paddingTop: 28 },
  notice: { marginTop: 20, padding: 14, borderRadius: 8, backgroundColor: ink.tone, gap: 10 },
  noticeText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: ink.ink2 },
  foot: { alignItems: 'center', paddingTop: 18 },
  footLinks: { flexDirection: 'row', gap: 28 },
  footLink: { minHeight: TARGET, minWidth: TARGET, justifyContent: 'center', alignItems: 'center' },
  // As in the design: 13pt, "Privacy" regular and "Help" (the call link) medium.
  footText: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: ink.ink,
    textDecorationLine: 'underline',
  },
  footHelp: { fontFamily: fontFamily.medium },
  copy: { fontFamily: fontFamily.regular, fontSize: 12, color: ink.mute, marginTop: 4 },
});
