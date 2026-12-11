import { TEXT_CAP } from '../ui/ds';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Press';
import { ToastIn } from './Toast';
import { isAndroid } from './platform';
import { Icon } from '../account/icons';
import { fontFamily, t } from '../theme';

/**
 * Native feel (owner 11-12-2026): a short confirmation with at most one action, drawn the way
 * each platform draws it.
 *
 * - Android: the Material 3 snackbar at the foot (inverse surface, 4 dp corners, the action in a
 *   light orange), rising above the tab bar.
 * - iOS (and the web build): a banner that comes down from the top, a white card with a soft
 *   shadow, the green tick, the words and the action at its end. iOS has no toasts.
 *
 * Nothing waits for it; the caller decides how long it stays. With an action it takes a tap on
 * itself only (the page around it stays usable).
 */
export interface SnackAction {
  label: string;
  onPress: () => void;
}

/** Android's snackbar action colour on the inverse surface (8.1:1). */
export const SNACK_ACTION = '#FFB95C';
/** Android's inverse surface (Material 3). */
export const SNACK_BG = '#313033';

export type SnackLook = 'snackbar' | 'banner';
export const snackLook = (os?: string): SnackLook => (isAndroid(os) ? 'snackbar' : 'banner');

/** The body alone (pure, for tests). */
export function SnackView({
  text,
  action,
  look = snackLook(),
}: {
  text: string;
  action?: SnackAction;
  look?: SnackLook;
}) {
  const bar = look === 'snackbar';
  return (
    <View
      style={bar ? n.bar : n.banner}
      accessibilityLiveRegion="polite"
      accessibilityRole={action ? undefined : 'alert'}
    >
      {!bar && (
        <View style={n.tick}>
          <Icon name="check" size={14} color={t.cardBg} />
        </View>
      )}
      <Text
        maxFontSizeMultiplier={TEXT_CAP.ui}
        style={bar ? n.barText : n.bannerText}
        numberOfLines={2}
      >
        {text}
      </Text>
      {action && (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          hitSlop={8}
          style={bar ? n.barAct : n.bannerAct}
        >
          <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={bar ? n.barActText : n.bannerActText}>
            {action.label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** The snackbar or banner, placed: `bottom` above the tab bar (Android), `top` under the clock (iOS). */
export function Snack({
  show,
  text,
  action,
  top,
  bottom,
}: {
  show: boolean;
  text: string;
  action?: SnackAction;
  top: number;
  bottom: number;
}) {
  const look = snackLook();
  const bar = look === 'snackbar';
  return (
    <ToastIn
      show={show}
      from={bar ? 'bottom' : 'top'}
      interactive={action !== undefined}
      style={[
        n.wrap,
        bar ? { justifyContent: 'flex-end', paddingBottom: bottom } : { paddingTop: top },
      ]}
    >
      <SnackView text={text} action={action} look={look} />
    </ToastIn>
  );
}

const n = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    paddingHorizontal: 12,
    alignItems: 'stretch',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: 4,
    backgroundColor: SNACK_BG,
    elevation: 6,
  },
  barText: {
    flex: 1,
    paddingVertical: 14,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: '#F4EFF4',
  },
  barAct: { minHeight: 48, paddingHorizontal: 8, justifyContent: 'center' },
  barActText: { fontFamily: fontFamily.semibold, fontSize: 14, color: SNACK_ACTION },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 520,
    minHeight: 56,
    paddingLeft: 14,
    paddingRight: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  tick: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.green700,
  },
  bannerText: {
    flex: 1,
    paddingVertical: 12,
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    color: t.ink900,
  },
  bannerAct: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    justifyContent: 'center',
    backgroundColor: t.btnPrimary,
  },
  bannerActText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.btnText },
});
