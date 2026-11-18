import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { fontFamily, ink, TARGET } from '../theme';
import { AlertIcon } from './icons';

/** The sign-in screens' type and controls (docs/design/login-values.md). */

export const Title = ({ children, small }: { children: ReactNode; small?: boolean }) => (
  <Text accessibilityRole="header" style={[t.title, small && t.titleSmall]}>
    {children}
  </Text>
);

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

/** The main button: 56pt, 28 radius, yellow; a spinner replaces the label while waiting. */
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
    <Pressable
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
    </Pressable>
  );
}

/** A text link with a 44pt target. */
export const LinkButton = ({
  label,
  onPress,
  role = 'button',
}: {
  label: string;
  onPress: () => void;
  role?: 'button' | 'link';
}) => (
  <Pressable accessibilityRole={role} onPress={onPress} style={t.link} hitSlop={4}>
    <Text style={t.linkText}>{label}</Text>
  </Pressable>
);

/** The hint line: red with an alert icon when `bad`, announced either way. */
export function Msg({ text, bad, title }: { text: string; bad?: boolean; title?: string }) {
  if (!text) return null;
  return (
    <View
      accessibilityRole={bad ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      style={[t.msg, bad && t.msgBad]}
    >
      {bad && <AlertIcon />}
      <View style={t.msgBody}>
        {title ? <Text style={[t.msgTitle, bad && t.bad]}>{title}</Text> : null}
        <Text style={[t.msgText, bad && t.bad]}>{text}</Text>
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
  titleSmall: { fontSize: 24, lineHeight: 29 },
  lede: {
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    color: ink.ink2,
    marginBottom: 20,
  },
  label: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    color: ink.ink,
    marginBottom: 8,
  },
  primary: {
    minHeight: 56,
    borderRadius: 28,
    backgroundColor: ink.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    marginTop: 16,
  },
  primaryPressed: { backgroundColor: '#F7A70B' },
  primaryText: { fontFamily: fontFamily.semibold, fontSize: 17, color: ink.ink },
  act: {
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: ink.ink,
    backgroundColor: ink.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    marginTop: 12,
  },
  actPressed: { backgroundColor: ink.tone },
  actText: { fontFamily: fontFamily.semibold, fontSize: 16, color: ink.ink },
  disabled: { backgroundColor: ink.disabledBg, borderColor: ink.disabledBg },
  disabledText: { color: ink.disabledText },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { minHeight: TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: ink.ink,
    textDecorationLine: 'underline',
  },
  msg: { flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'flex-start' },
  msgBad: { backgroundColor: ink.errorBg, borderRadius: 8, padding: 12 },
  msgBody: { flex: 1 },
  msgTitle: { fontFamily: fontFamily.semibold, fontSize: 15, color: ink.ink, marginBottom: 2 },
  msgText: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: ink.ink2 },
  bad: { color: ink.error },
});
