import { foldNext } from '../ui/motion';
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  Animated,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Pressable } from '../ui/Press';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { contentWidth, formGutter } from '../ui/layout';
import {
  PRIVACY_NOTICE,
  type FirmChoice,
  type LoginCompleteBody,
  type LoginWait,
} from '@mygronext/shared';
import {
  complete as completeLogin,
  resetFlow,
  retryPendingRevoke,
  type ScreenStep,
} from '../auth/login-api';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { fontFamily, ink, TARGET } from '../theme';
import { Bar } from './Bar';
import { CodeStep } from './CodeStep';
import { DoneStep } from './DoneStep';
import { FirmStep } from './FirmStep';
import { useEntrance, useReducedMotion } from './motion';
import { LockedStep } from './LockedStep';
import { completeFailure, INITIAL_LOGIN, LOGIN_LOGO_ROW, loginLayout, loginReducer } from './logic';
import { PhoneStep } from './PhoneStep';
import { PrivacyStep } from './PrivacyStep';
import { ShowcaseMore, ShowcaseTop } from './Showcase';
import { TurnstileToken, type TurnstileHandle } from './TurnstileToken';
import { useCallUrl } from '../contact';
import { useProtectedScreen } from '../security/protect';
import { prefetchMe } from '../session';

/** A step's content, rising in when it appears (the screen change; native driver). */
function Enter({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  const { opacity, translateY } = useEntrance(reduced);
  return <Animated.View style={{ opacity, transform: [{ translateY }] }}>{children}</Animated.View>;
}

/**
 * The myGroNext sign-in, native (Ruling 392, amends direction F): number → code → (privacy | firm) → done.
 * Tokens never reach these screens: login-api.ts puts them in the secure store.
 */
export function LoginScreen({ onSignedIn }: { onSignedIn(firm: FirmChoice): void }) {
  const callUrl = useCallUrl();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const side = width < 375 ? 16 : 20;
  // Ruling 467: on a wide window the form and card are held to 440 pt, centred
  const formSide = formGutter(width, contentWidth(width) - insets.left - insets.right, side);
  const reduced = useReducedMotion();
  const turnstile = useRef<TurnstileHandle>(null);
  // Code I2: the transitions are logic.ts's loginReducer, tested without React Native.
  const [state, dispatch] = useReducer(loginReducer, INITIAL_LOGIN);
  const mobile = state.mobile;
  const [accepted, setAccepted] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [showPrivacy, setShowPrivacy] = useState(false);

  const [keyboard, setKeyboard] = useState(0);

  useEffect(() => () => resetFlow(), []);
  // Security review L2: the sign-in (number, code) is out of screenshots and the recents list;
  // block only, there is no session to report a screenshot with.
  useProtectedScreen('home', false);
  // Security review L5: send the server revoke of a log out that was done offline.
  useEffect(() => {
    void retryPendingRevoke();
  }, []);

  // Design C1 / Ruling 434: the scene gives its room to the form while the keyboard is up, so
  // "Get code" stays above the number pad (iOS's number pad has no return key).
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboard(Math.max(1, e.endCoordinates.height)),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboard(0),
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
  // Sign-in speed (09-12-2026): the session is stored; ask `/me` now, while the tick shows.
  const signedIn = state.step === 'done';
  useEffect(() => {
    if (signedIn) prefetchMe();
  }, [signedIn]);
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
    // Ruling 434: white, Amazon-like. The logo row, the still scene and its headline (at most
    // 40% of the screen), the form, then the facts and the brands; loginLayout() keeps "Get code"
    // above the fold, keyboard up or down.
    const layout = loginLayout({
      width: width - insets.left - insets.right,
      height,
      top: insets.top,
      bottom: insets.bottom,
      keyboard,
      gutter: side,
    });
    return (
      <View style={s.white}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView
          style={s.fill}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={s.fill}
            contentContainerStyle={s.grow}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            bounces={false}
          >
            <View
              style={[
                s.top,
                {
                  paddingTop: insets.top,
                  minHeight: LOGIN_LOGO_ROW + insets.top,
                  paddingLeft: side + insets.left,
                  paddingRight: 8 + insets.right,
                },
              ]}
            >
              <Image
                source={logo}
                style={s.logo}
                resizeMode="contain"
                accessible
                accessibilityRole="image"
                accessibilityLabel="myGroNext"
              />
              <View style={s.grow} />
              {callUrl && (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="Help, call GroNext"
                  onPress={() => void Linking.openURL(callUrl)}
                  style={s.help}
                >
                  <Text style={s.helpText}>Help</Text>
                </Pressable>
              )}
            </View>
            {layout.frame > 0 && (
              <ShowcaseTop height={layout.frame} side={formSide + insets.left} />
            )}
            <View
              style={[
                s.form,
                {
                  paddingBottom: 20 + insets.bottom,
                  paddingLeft: formSide + insets.left,
                  paddingRight: formSide + insets.right,
                },
              ]}
            >
              {content}
              <ShowcaseMore />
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
            { paddingLeft: formSide + insets.left, paddingRight: formSide + insets.right },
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
                onPress={() => {
                  foldNext();
                  setShowPrivacy((v) => !v);
                }}
                style={s.footLink}
              >
                <Text style={s.footText}>Privacy</Text>
              </Pressable>
              {callUrl && (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => void Linking.openURL(callUrl)}
                  style={s.footLink}
                >
                  <Text style={[s.footText, s.footHelp]}>Help</Text>
                </Pressable>
              )}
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
  white: { flex: 1, backgroundColor: ink.white },
  top: { flexDirection: 'row', alignItems: 'center', backgroundColor: ink.white },
  logo: { height: 26, width: 148 },
  help: { minHeight: TARGET, minWidth: TARGET, paddingHorizontal: 12, justifyContent: 'center' },
  helpText: { fontFamily: fontFamily.semibold, fontSize: 15, color: ink.ink },
  form: { flexGrow: 1, paddingTop: 20, backgroundColor: ink.white },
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
