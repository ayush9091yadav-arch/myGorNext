import { foldNext } from '../ui/motion';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native';
import {
  formatMobileDisplay,
  type LoginWait,
  normaliseMobile,
  phoneProblem,
  PRIVACY_NOTICE,
  SECURITY_CHECK_RETRY_AFTER_MS,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { requestCode } from '../auth/get-code';
import { attestor } from '../security/attest-native';
import { fontFamily, ink } from '../theme';
import type { TurnstileHandle } from './TurnstileToken';
import { FlagIN } from './icons';
import { hintFor, isTurnstileCancel, waitOf } from './logic';
import { Alert, Button, Label, Lede, LinkButton, Msg, Title } from './ui';

interface Props {
  initialMobile: string;
  /** A hint carried back from a later step (the sign-in timed out). */
  initialHint?: string;
  turnstile: RefObject<TurnstileHandle | null>;
  onSent(mobile: string): void;
  /** A wait screen: locked, over its limits or paused (Rulings 57, 391); `mobile` as typed. */
  onLocked(wait: LoginWait, mobile: string): void;
}

/** The hint for a failed "Get code": the API's code, or the security check that did not finish. */
/** One plain sentence for a failed request (logic.ts, shared with the code step). */
export const hintOf = hintFor;

/** The number. "Get code" is always enabled and checks the number when tapped. */
export function PhoneStep({ initialMobile, initialHint, turnstile, onSent, onLocked }: Props) {
  const [digits, setDigits] = useState(initialMobile);
  const [invalid, setInvalid] = useState('');
  const [hint, setHint] = useState(initialHint ?? '');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const narrow = useWindowDimensions().width < 375;
  const busyRef = useRef(false);
  const input = useRef<TextInputInstance>(null);
  // Token warm-up (07-12-2026): the check starts when this step appears, so the tap usually
  // finds a token ready. With none ready the tap waits: "Checking security…", Retry after 10 s.
  const [checking, setChecking] = useState(false);
  const [slow, setSlow] = useState(false);
  const [waitN, setWaitN] = useState(0);
  useEffect(() => {
    turnstile.current?.warm();
  }, [turnstile]);
  // Ruling 533: the device check's challenge is fetched now too (nothing on phones without it).
  useEffect(() => attestor.warm(), []);
  useEffect(() => {
    setSlow(false);
    if (!checking) return;
    const id = setTimeout(() => setSlow(true), SECURITY_CHECK_RETRY_AFTER_MS);
    return () => clearTimeout(id);
  }, [checking, waitN]);
  const retryCheck = () => {
    turnstile.current?.retry();
    setWaitN((n) => n + 1);
  };

  const onChange = (raw: string) => {
    setDigits(normaliseMobile(raw));
    setInvalid('');
    setHint('');
    setOffline(false);
  };

  const submit = async () => {
    if (busyRef.current) return;
    const problem = phoneProblem(digits);
    if (problem) {
      setInvalid(problem);
      input.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setHint('');
    setOffline(false);
    try {
      await requestCode(digits, turnstile.current, attestor, { onTurnstileWait: setChecking });
      onSent(digits);
    } catch (err) {
      // The partner closed the security check: stay on the number, no error.
      if (isTurnstileCancel(err)) return;
      if (err instanceof ApiError && err.code === 'network') setOffline(true);
      else {
        const wait = waitOf(err);
        if (wait !== null) onLocked(wait, digits);
        else setHint(hintOf(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setChecking(false);
    }
  };

  return (
    <View>
      <Title>Sign in</Title>
      <View style={{ marginBottom: narrow ? 8 : 12 }}>
        <Lede>Enter your registered mobile number.</Lede>
      </View>
      <Label nativeID="phone-label">Mobile number</Label>
      <View style={[s.field, focused && s.fieldFocus, invalid !== '' && s.fieldBad]}>
        <View style={s.cc} accessible accessibilityLabel="India, plus 91">
          <FlagIN />
          <Text style={s.ccText}>+91</Text>
        </View>
        <TextInput
          ref={input}
          style={s.input}
          value={formatMobileDisplay(digits)}
          onChangeText={onChange}
          onSubmitEditing={() => {
            if (digits.length === 10) void submit();
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          inputMode="numeric"
          textContentType="telephoneNumber"
          autoComplete="tel"
          returnKeyType="go"
          // Design I4: room for a pasted or autofilled +91 98765 43210 (normaliseMobile trims it);
          // 11 cut such a number into a wrong one before it was read.
          maxLength={16}
          placeholder="10-digit mobile number"
          placeholderTextColor={ink.placeholder}
          accessibilityLabelledBy="phone-label"
          accessibilityLabel="Mobile number"
          accessibilityHint={invalid || undefined}
        />
      </View>
      <Msg text={invalid || hint} bad reserve />
      {offline && (
        <Alert
          title="No internet connection"
          text="Nothing was sent. Check your connection and try again."
        />
      )}
      <Button
        label={offline ? 'Try again' : 'Get code'}
        busy={busy}
        // Ruling 433 (review point 68): grey until ten digits are typed
        disabled={digits.length !== 10}
        onPress={() => void submit()}
        // Ruling 434 must-fix 8: 48 pt on the number step (still above the 44 pt target)
        style={s.getCode}
      />
      {/* The row keeps its height, so "Checking security…" appearing moves nothing below it. */}
      <View style={s.check} accessibilityLiveRegion="polite">
        {checking && (
          <>
            <Text style={s.checkText}>Checking security…</Text>
            {slow && <LinkButton label="Retry" onPress={retryCheck} />}
          </>
        )}
      </View>
      <Text style={s.legal}>
        By continuing, you agree to GroNext&apos;s Terms of use and Privacy notice.
      </Text>
      {/* Design I6: its own 44pt control, reachable with VoiceOver (a link nested in the
          sentence was not). */}
      <View style={s.legalAct}>
        <LinkButton
          label="Privacy notice"
          expanded={showNotice}
          onPress={() => {
            foldNext();
            setShowNotice((v) => !v);
          }}
        />
      </View>
      {showNotice && (
        // Design M5: one element, read as a whole (a label without `accessible` did nothing).
        <View style={s.notice} accessible>
          {PRIVACY_NOTICE.en.split('\n\n').map((p) => (
            <Text key={p} style={s.noticeText}>
              {p}
            </Text>
          ))}
        </View>
      )}
      <Text style={[s.help, narrow && s.helpNarrow]}>
        <Text style={s.helpStrong}>New to myGroNext?</Text> Contact GroNext team to get your login.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    paddingHorizontal: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: ink.field,
    borderRadius: 8,
    backgroundColor: ink.white,
  },
  fieldFocus: { borderColor: ink.ink, boxShadow: '0 0 0 2px #FECC00, 0 0 0 4px #000' },
  fieldBad: { borderColor: ink.error },
  cc: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 28,
    paddingRight: 12,
    borderRightWidth: 1,
    borderRightColor: ink.lineSoft,
  },
  ccText: { fontFamily: fontFamily.medium, fontSize: 17, color: ink.ink },
  input: {
    flex: 1,
    height: 50,
    padding: 0,
    fontFamily: fontFamily.medium,
    fontSize: 18,
    color: ink.ink,
    outlineWidth: 0,
  },
  legal: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 18,
    color: ink.ink2,
    marginTop: 20,
  },
  legalAct: { alignSelf: 'flex-start' },
  getCode: { minHeight: 48, borderRadius: 24 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8, minHeight: 28 },
  checkText: { fontFamily: fontFamily.regular, fontSize: 13, color: ink.ink2 },
  notice: { marginTop: 12, padding: 14, gap: 10, borderRadius: 8, backgroundColor: ink.tone },
  noticeText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 21, color: ink.ink2 },
  help: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: ink.ink,
    marginTop: 6,
  },
  helpNarrow: { fontSize: 12 },
  helpStrong: { fontFamily: fontFamily.semibold },
});
