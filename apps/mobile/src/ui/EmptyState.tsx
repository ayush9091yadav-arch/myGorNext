import { PressScale } from './PressScale';
import { Enter } from './Enter';
import { StyleSheet, Text, View } from 'react-native';
import { EMPTY_STATE, ERROR_STATE, errorReason } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, light, t, TARGET } from '../theme';

/**
 * Ruling 429 (Showroom Phase 3): an empty state (cart, Wish List, no results), hook-free: one
 * 40 px line icon in a 96 px tinted circle, an 18/700 headline, one 14 px line and one yellow
 * button (when there is somewhere to go).
 */
export function EmptyState({
  kind,
  title,
  onGo,
}: {
  kind: keyof typeof EMPTY_STATE;
  /** The headline when it is not the kind's own (no results: the words searched). */
  title?: string;
  onGo?: () => void;
}) {
  const e = EMPTY_STATE[kind];
  const head = title ?? ('title' in e ? e.title : '');
  return (
    <View style={s.box}>
      {/* Ruling 553: an empty list is seen now and then, so it arrives in order, quickly */}
      <Enter>
        <View style={s.circle} importantForAccessibility="no-hide-descendants">
          <Icon name={e.icon} size={40} color={t.ink900} />
        </View>
      </Enter>
      <Enter index={1}>
        <Text style={s.title} accessibilityRole="header">
          {head}
        </Text>
      </Enter>
      <Enter index={2}>
        <Text style={s.line}>{e.line}</Text>
      </Enter>
      {onGo && (
        <Enter index={3}>
          <PressScale
            accessibilityRole="button"
            onPress={onGo}
            style={({ pressed }) => [s.go, pressed && s.goOn]}
          >
            <Text style={s.goText}>{e.action}</Text>
          </PressScale>
        </Enter>
      )}
    </View>
  );
}

/**
 * Review P1 point 64 (Ruling 432 Part C): a failed load, in the empty state's shape and look: the
 * icon circle, "We could not load this", one reason line (busy, offline, or what did not load)
 * and the yellow Try again. Hook-free.
 */
export function ErrorState({
  what,
  code,
  onRetry,
}: {
  /** What did not load, as the start of a sentence: "Your orders", "The catalogue". */
  what: string;
  /** The API's error code, when it sent one. */
  code?: string | undefined;
  onRetry: () => void;
}) {
  return (
    <View style={s.box} accessibilityLiveRegion="polite">
      <View style={s.circle} importantForAccessibility="no-hide-descendants">
        <Icon name={ERROR_STATE.icon} size={40} color={t.ink900} />
      </View>
      <Text style={s.title} accessibilityRole="header">
        {ERROR_STATE.title}
      </Text>
      <Text style={s.line}>{errorReason(code, what)}</Text>
      <PressScale
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [s.go, pressed && s.goOn]}
      >
        <Text style={s.goText}>{ERROR_STATE.action}</Text>
      </PressScale>
    </View>
  );
}

const s = StyleSheet.create({
  box: { alignItems: 'center', gap: 8, paddingVertical: 20, paddingHorizontal: 8 },
  circle: {
    width: 96,
    height: 96,
    marginBottom: 8,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: light.tint,
  },
  title: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    lineHeight: 24,
    color: t.ink900,
    textAlign: 'center',
  },
  line: {
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink600,
    textAlign: 'center',
  },
  go: {
    minHeight: TARGET,
    marginTop: 8,
    paddingHorizontal: 28,
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.btnBuy,
    backgroundColor: t.btnPrimary,
  },
  goOn: { backgroundColor: t.btnPrimaryPressed },
  goText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
});
