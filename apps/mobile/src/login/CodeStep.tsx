import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Animated,
  Linking,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native';
import { Pressable } from '../ui/Press';
import {
  codeDigitsFromPaste,
  formatResendTimer,
  type LoginWait,
  maskMobileForCode,
  NEVER_ASK_COPY,
  OTP_LENGTH,
  OTP_RESEND_SECONDS,
  OTP_TTL_SECONDS,
} from '@mygronext/shared';
import { requestCode } from '../auth/get-code';
import { verifyOtp, type ScreenStep } from '../auth/login-api';
import { attestor } from '../security/attest-native';
import { fontFamily, ink } from '../theme';
import { CallIcon, ShieldIcon } from './icons';
import { codeAction, EXPIRED_COPY, resendFailure, verifyFailure, type CodeOutcome } from './logic';
import { shake } from './motion';
import type { TurnstileHandle } from './TurnstileToken';
import { Alert, Button, LinkButton, Msg, t, Title } from './ui';
import { useCallUrl } from '../contact';

interface Props {
  mobile: string;
  reduced: boolean;
  turnstile: RefObject<TurnstileHandle | null>;
  onBack(hint?: string): void;
  onStep(step: ScreenStep): void;
  /** A wait screen from Sign in or Resend: locked or paused (Rulings 57, 391). */
  onLocked(wait: LoginWait): void;
}

type Note = { text: string; kind: '' | 'bad' | 'good' };
const NONE: Note = { text: '', kind: '' };
/** The pause after the 6th digit before the code goes (design: 160 ms). */
const AUTO_SUBMIT_MS = 160;

/** Seconds left of `total` since `from`, by the clock (an app in the background loses no time). */
const left = (from: number, total: number) =>
  Math.max(0, total - Math.floor((Date.now() - from) / 1000));

/**
 * The 6-digit code: ONE field (iOS `oneTimeCode`, Android `sms-otp` autofill, paste) drawn as
 * 3 + 3 cells. The 6th digit submits; a wrong code shakes, says how many tries are left and
 * clears. One timer: "Resend code in 0:59", then "Resend code" and the "No code yet?" help.
 */
export function CodeStep({ mobile, reduced, turnstile, onBack, onStep, onLocked }: Props) {
  const callUrl = useCallUrl();
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'code' | 'new'>('code');
  const [note, setNote] = useState<Note>(NONE);
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(() => Date.now());
  const [, tick] = useState(0);
  const busyRef = useRef(false);
  const sentFor = useRef('');
  const input = useRef<TextInputInstance>(null);
  const shakeX = useRef(new Animated.Value(0)).current;
  const caret = useRef(new Animated.Value(1)).current;
  const [focused, setFocused] = useState(false);
  const narrow = useWindowDimensions().width < 375;
  // Warm the security check for "Resend code" (token warm-up, 07-12-2026).
  useEffect(() => {
    turnstile.current?.warm();
  }, [turnstile]);
  // Ruling 533: no challenge is fetched ahead here. "Resend code" is rare and each challenge
  // counts against the IP's hourly budget; requestCode fetches one when it is needed.

  // The blinking caret in the current empty cell (1 s, steps); still with reduced motion.
  useEffect(() => {
    if (reduced) return;
    const blink = Animated.loop(
      Animated.sequence([
        Animated.timing(caret, { toValue: 0, duration: 0, delay: 500, useNativeDriver: true }),
        Animated.timing(caret, { toValue: 1, duration: 0, delay: 500, useNativeDriver: true }),
      ]),
    );
    blink.start();
    return () => blink.stop();
  }, [caret, reduced]);

  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const resendLeft = left(sentAt, OTP_RESEND_SECONDS);
  const validLeft = left(sentAt, OTP_TTL_SECONDS);

  const needNew = useCallback((text: string) => {
    setMode('new');
    setCode('');
    setNote({ text, kind: 'bad' });
  }, []);

  useEffect(() => {
    if (validLeft === 0 && mode === 'code' && !busyRef.current) needNew(EXPIRED_COPY);
  }, [validLeft, mode, needNew]);

  /** Applies what logic.ts decided for a failed Sign in or resend. */
  const apply = useCallback(
    (o: CodeOutcome) => {
      switch (o.kind) {
        case 'locked':
          onLocked(o.wait);
          return;
        case 'new':
          needNew(o.text);
          return;
        case 'wrong':
          setNote({ text: o.text, kind: 'bad' });
          setCode('');
          shake(shakeX, reduced);
          input.current?.focus();
          return;
        case 'note':
          setNote({ text: o.text, kind: 'bad' });
          setCode('');
          return;
        case 'quiet':
          return;
      }
    },
    [needNew, onLocked, reduced, shakeX],
  );

  const verify = useCallback(
    async (value: string) => {
      if (busyRef.current || value.length !== OTP_LENGTH) return;
      busyRef.current = true;
      setBusy(true);
      try {
        onStep(await verifyOtp(mobile, value));
      } catch (err) {
        apply(verifyFailure(err));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [apply, mobile, onStep],
  );

  // The 6th digit submits, once per code.
  useEffect(() => {
    if (code.length !== OTP_LENGTH || mode !== 'code') {
      if (code.length < OTP_LENGTH) sentFor.current = '';
      return;
    }
    if (sentFor.current === code) return;
    sentFor.current = code;
    const id = setTimeout(() => void verify(code), AUTO_SUBMIT_MS);
    return () => clearTimeout(id);
  }, [code, mode, verify]);

  const resend = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await requestCode(mobile, turnstile.current, attestor);
      setMode('code');
      setCode('');
      setSentAt(Date.now());
      setNote({ text: 'New code sent.', kind: 'good' });
      input.current?.focus();
    } catch (err) {
      // A closed security check is 'quiet': the step stays as it was, no error.
      apply(resendFailure(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const off = mode === 'new';
  const main = codeAction(mode, resendLeft, code.length, false);
  const masked = maskMobileForCode(mobile);
  const cur = Math.min(code.length, OTP_LENGTH - 1);
  const bad = note.kind === 'bad';
  const isCur = (i: number) => !off && focused && i === cur;
  const cell = (i: number) => (
    <View
      key={i}
      style={[
        i === OTP_LENGTH / 2 && { marginLeft: narrow ? 8 : 12 },
        s.cell,
        code[i] !== undefined && s.cellFilled,
        isCur(i) && s.cellCur,
        bad && s.cellBad,
        off && s.cellOff,
      ]}
    >
      {code[i] !== undefined ? (
        <Text style={[s.cellText, off && s.cellTextOff]}>{code[i]}</Text>
      ) : isCur(i) ? (
        <Animated.View style={[s.caret, { opacity: caret }]} />
      ) : null}
    </View>
  );

  return (
    <View>
      <Title small>{`Enter the ${OTP_LENGTH}-digit code`}</Title>
      <Text
        style={[t.lede, s.sent]}
        // Design M3: "ending in 0", not "bullet bullet bullet bullet".
        accessibilityLabel={`Sent on WhatsApp to +91 ${mobile.slice(0, 5)}, ending in ${mobile.slice(-1)}.`}
      >
        Sent on WhatsApp to <Text style={s.bold}>{masked}</Text>.
      </Text>
      <View style={s.change}>
        <LinkButton label="Change number" onPress={() => onBack()} />
      </View>

      <Pressable onPress={() => input.current?.focus()} accessible={false}>
        <Animated.View
          style={[s.otp, { gap: narrow ? 5 : 6, transform: [{ translateX: shakeX }] }]}
        >
          {Array.from({ length: OTP_LENGTH }, (_, i) => i).map(cell)}
          {/* The one real field, over the cells: autofill, paste and screen readers use it. */}
          <TextInput
            ref={input}
            style={s.hiddenInput}
            value={code}
            editable={!off}
            autoFocus
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChangeText={(v) => {
              setCode(codeDigitsFromPaste(v).join(''));
              if (bad && mode === 'code') setNote(NONE);
            }}
            keyboardType="number-pad"
            inputMode="numeric"
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            maxLength={OTP_LENGTH + 8}
            caretHidden
            contextMenuHidden={false}
            accessibilityLabel={`${OTP_LENGTH}-digit code`}
            accessibilityHint={NEVER_ASK_COPY}
            // Design M3: digit by digit, not as one large number.
            accessibilityValue={{
              text:
                code === ''
                  ? `0 of ${OTP_LENGTH} digits`
                  : `${code.split('').join(' ')}, ${code.length} of ${OTP_LENGTH} digits`,
            }}
          />
        </Animated.View>
      </Pressable>

      <Msg text={note.text} bad={bad} good={note.kind === 'good'} reserve style={s.msg} />
      <View style={s.trust}>
        <ShieldIcon />
        <Text style={s.trustText}>{NEVER_ASK_COPY}</Text>
      </View>

      <Button
        style={s.signIn}
        label={main.label}
        busy={busy}
        disabled={main.disabled}
        onPress={() => {
          if (main.action === 'resend') void resend();
          else if (main.action === 'verify') void verify(code);
        }}
      />

      {!off && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: resendLeft > 0 || busy }}
          disabled={resendLeft > 0 || busy}
          onPress={() => void resend()}
          style={s.resend}
        >
          <Text style={[s.resendText, resendLeft > 0 && s.resendWait]}>
            {resendLeft > 0 ? formatResendTimer(resendLeft) : 'Resend code'}
          </Text>
        </Pressable>
      )}

      {!off && resendLeft === 0 && (
        <>
          <Alert
            title="No code yet?"
            text="This number may not be registered with GroNext. Contact GroNext team to get access."
          />
          {callUrl && (
            <Button
              kind="act"
              label="Call GroNext"
              icon={<CallIcon />}
              onPress={() => void Linking.openURL(callUrl)}
            />
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bold: { fontFamily: fontFamily.semibold, color: ink.ink },
  sent: { marginBottom: 0 },
  signIn: { marginTop: 16 },
  change: { marginBottom: 12 },
  otp: { flexDirection: 'row' },
  cell: {
    flex: 1,
    height: 56,
    borderWidth: 1,
    borderColor: ink.field,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.white,
  },
  cellFilled: { borderColor: ink.ink },
  cellCur: { borderColor: ink.ink, boxShadow: '0 0 0 2px #FECC00, 0 0 0 3.5px #000' },
  cellBad: { borderColor: ink.error, backgroundColor: ink.errorBg },
  cellOff: { backgroundColor: ink.tone },
  cellText: { fontFamily: fontFamily.semibold, fontSize: 24, lineHeight: 28, color: ink.ink },
  cellTextOff: { color: ink.mute },
  caret: { width: 2, height: 26, backgroundColor: ink.ink },
  msg: { marginTop: 8, marginBottom: 2 },
  hiddenInput: {
    ...StyleSheet.absoluteFill,
    color: 'transparent',
    backgroundColor: 'transparent',
    fontSize: 1,
    outlineWidth: 0,
  },
  trust: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trustText: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 19,
    color: ink.ink2,
    flex: 1,
  },
  resend: { minHeight: 44, justifyContent: 'center', alignSelf: 'center', marginTop: 6 },
  resendText: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: ink.ink,
    textDecorationLine: 'underline',
  },
  resendWait: { color: ink.mute, textDecorationLine: 'none' },
});
