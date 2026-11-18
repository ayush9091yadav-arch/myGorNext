import { useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { formatMobileDisplay, normaliseMobile, phoneProblem, loginHint } from '@mygronext/shared';
import { ApiError } from '../api/client';
import { requestOtp } from '../auth/login-api';
import { fontFamily, ink } from '../theme';
import type { TurnstileHandle } from './TurnstileToken';
import { Button, Label, Lede, Msg, Title } from './ui';

interface Props {
  initialMobile: string;
  /** A hint carried back from a later step (the sign-in timed out). */
  initialHint?: string;
  turnstile: RefObject<TurnstileHandle | null>;
  onSent(mobile: string): void;
}

/** The hint for a failed "Get code": the API's code, or the security check that did not finish. */
export function hintOf(err: unknown): string {
  if (err instanceof ApiError) return loginHint(err.code, err.details?.retryAfterSeconds);
  return loginHint('turnstile');
}

/** The number. "Get code" is always enabled and checks the number when tapped. */
export function PhoneStep({ initialMobile, initialHint, turnstile, onSent }: Props) {
  const [digits, setDigits] = useState(initialMobile);
  const [invalid, setInvalid] = useState('');
  const [hint, setHint] = useState(initialHint ?? '');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const busyRef = useRef(false);
  const input = useRef<TextInputInstance>(null);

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
      const token = await (turnstile.current?.get() ?? Promise.reject(new Error('turnstile')));
      await requestOtp(digits, token);
      onSent(digits);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'network') setOffline(true);
      else setHint(hintOf(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View>
      <Title>Welcome, partner</Title>
      <Lede>Sign in with your registered mobile number.</Lede>
      <Label nativeID="phone-label">Mobile number</Label>
      <View style={[s.field, focused && s.fieldFocus, invalid !== '' && s.fieldBad]}>
        <View style={s.cc} accessible accessibilityLabel="India, plus 91">
          <Text style={s.flag}>🇮🇳</Text>
          <Text style={s.ccText}>+91</Text>
        </View>
        <TextInput
          ref={input}
          style={s.input}
          value={formatMobileDisplay(digits)}
          onChangeText={onChange}
          onSubmitEditing={() => void submit()}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          inputMode="numeric"
          textContentType="telephoneNumber"
          autoComplete="tel"
          returnKeyType="go"
          maxLength={11}
          placeholder="98250 00000"
          placeholderTextColor={ink.placeholder}
          accessibilityLabelledBy="phone-label"
          accessibilityLabel="Mobile number"
          accessibilityHint={invalid || undefined}
        />
      </View>
      <Msg text={invalid || hint} bad />
      {offline && (
        <Msg
          bad
          title="No internet connection"
          text="Nothing was sent. Check your connection and try again."
        />
      )}
      <Button
        label={offline ? 'Try again' : 'Get code'}
        busy={busy}
        onPress={() => void submit()}
      />
      <Text style={s.legal}>
        By continuing, you agree to GroNext&apos;s Terms of use and Privacy notice.
      </Text>
      <Text style={s.help}>New partner? Ask your GroNext sales contact.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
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
    gap: 6,
    paddingHorizontal: 12,
    borderRightWidth: 1,
    borderRightColor: ink.line,
    alignSelf: 'stretch',
  },
  flag: { fontSize: 17 },
  ccText: { fontFamily: fontFamily.medium, fontSize: 17, color: ink.ink },
  input: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 12,
    fontFamily: fontFamily.medium,
    fontSize: 18,
    color: ink.ink,
  },
  legal: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 17,
    color: ink.mute,
    marginTop: 14,
  },
  help: { fontFamily: fontFamily.regular, fontSize: 13, color: ink.ink2, marginTop: 10 },
});
