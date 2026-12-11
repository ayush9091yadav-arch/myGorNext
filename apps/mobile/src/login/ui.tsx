import { PressScale } from '../ui/PressScale';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  findNodeHandle,
  Platform,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { Pressable } from '../ui/Press';
import { fontFamily, ink, t as tokens, TARGET } from '../theme';
import { AlertIcon } from './icons';

/** The sign-in screens' type and controls (docs/design/login-values.md). */

/**
 * A step's title. Design I1: when a step appears, screen-reader focus moves to its title, so
 * the new screen is read (each step mounts afresh, keyed by step in LoginScreen).
 */
export function Title({ children, small }: { children: ReactNode; small?: boolean }) {
  const ref = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const node = findNodeHandle(ref.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, []);
  return (
    <Text ref={ref} accessibilityRole="header" style={[t.title, small && t.titleSmall]}>
      {children}
    </Text>
  );
}

/**
 * Design I3: iOS speaks neither live regions nor role "alert" on its own, so a new message is
 * announced there; Android already reads the live region.
 */
function useSpoken(text: string): void {
  useEffect(() => {
    if (text && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}

export const Lede = ({ children }: { children: ReactNode }) => (
  <Text style={t.lede}>{children}</Text>
);

export const Label = ({ children, nativeID }: { children: ReactNode; nativeID?: string }) => (
  <Text nativeID={nativeID} style={t.label}>
    {children}
  </Text>
);

interface ButtonProps {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  kind?: 'primary' | 'act';
  icon?: ReactNode;
  style?: ViewStyle;
  accessibilityHint?: string;
}

/** The main button: 56pt, 28 radius, the standard yellow; a spinner replaces the label while waiting. */
export function Button({
  label,
  onPress,
  busy,
  disabled,
  kind = 'primary',
  icon,
  style,
  accessibilityHint,
}: ButtonProps) {
  const off = disabled === true;
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: busy === true, disabled: off }}
      disabled={off}
      onPress={() => {
        if (!busy) onPress();
      }}
      style={({ pressed }) => [
        kind === 'primary' ? t.primary : t.act,
        off && t.disabled,
        pressed && !off && (kind === 'primary' ? t.primaryPressed : t.actPressed),
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={ink.ink} />
      ) : (
        <View style={t.btnRow}>
          {icon}
          <Text style={[kind === 'primary' ? t.primaryText : t.actText, off && t.disabledText]}>
            {label}
          </Text>
        </View>
      )}
    </PressScale>
  );
}

/** A text link with a 44pt target. */
export const LinkButton = ({
  label,
  onPress,
  role = 'button',
  expanded,
}: {
  label: string;
  onPress: () => void;
  role?: 'button' | 'link';
  /** For a link that shows or hides something below it. */
  expanded?: boolean;
}) => (
  <Pressable
    accessibilityRole={role}
    {...(expanded !== undefined && { accessibilityState: { expanded } })}
    onPress={onPress}
    style={t.link}
    hitSlop={4}
  >
    <Text style={t.linkText}>{label}</Text>
  </Pressable>
);

/**
 * The message line under a field (web `.msg`: 13/20, red when `bad`). `reserve` keeps its
 * 20pt line when empty (the number step), so nothing moves when a message appears.
 */
export function Msg({
  text,
  bad,
  good,
  reserve,
  style,
}: {
  text: string;
  bad?: boolean;
  good?: boolean;
  reserve?: boolean;
  style?: ViewStyle;
}) {
  useSpoken(text);
  if (!text && !reserve) return null;
  return (
    <View accessibilityLiveRegion="polite" style={[t.line, style]}>
      {text ? (
        <Text
          accessibilityRole={bad ? 'alert' : 'text'}
          style={[t.lineText, bad && t.bad, good && t.good]}
        >
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/** The boxed notice (web `.alert`): red for errors, tone for "No internet" and "No code yet?". */
export function Alert({ text, bad, title }: { text: string; bad?: boolean; title?: string }) {
  useSpoken(title ? `${title} ${text}` : text);
  return (
    <View
      accessibilityRole={bad ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      style={[t.alert, bad ? t.alertBad : t.alertNote]}
    >
      <AlertIcon color={bad ? ink.error : ink.ink2} />
      <View style={t.alertBody}>
        {title ? <Text style={t.alertTitle}>{title}</Text> : null}
        <Text style={t.alertText}>{text}</Text>
      </View>
    </View>
  );
}

export const t = StyleSheet.create({
  title: {
    fontFamily: fontFamily.semibold,
    fontSize: 26,
    lineHeight: 31,
    letterSpacing: -0.5,
    color: ink.ink,
    marginBottom: 6,
  },
  titleSmall: { fontSize: 24, lineHeight: 29, marginBottom: 8 },
  lede: {
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: ink.ink2,
    marginBottom: 8,
  },
  label: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    color: ink.ink,
    marginBottom: 8,
  },
  // Review P1 point 66 (Ruling 432 Part C): the standard yellow of every main button
  // (btnPrimary, #FFD814), not the logo's gold.
  primary: {
    minHeight: 56,
    borderRadius: 28,
    backgroundColor: tokens.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    marginTop: 8,
  },
  primaryPressed: { backgroundColor: tokens.btnPrimaryPressed },
  primaryText: { fontFamily: fontFamily.semibold, fontSize: 17, color: tokens.btnText },
  act: {
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: ink.ink,
    backgroundColor: ink.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 8,
  },
  actPressed: { backgroundColor: ink.tone },
  actText: { fontFamily: fontFamily.semibold, fontSize: 16, color: ink.ink },
  disabled: { backgroundColor: ink.disabledBg, borderColor: ink.disabledBg },
  disabledText: { color: ink.disabledText },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  link: { minHeight: TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: ink.ink,
    textDecorationLine: 'underline',
  },
  line: { marginTop: 6, minHeight: 20 },
  lineText: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 20, color: ink.mute },
  alert: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  alertBad: { backgroundColor: ink.errorBg },
  alertNote: { backgroundColor: ink.tone },
  alertBody: { flex: 1 },
  alertTitle: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 22, color: ink.ink },
  alertText: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: ink.ink2 },
  bad: { color: ink.error },
  good: { color: ink.success },
});
