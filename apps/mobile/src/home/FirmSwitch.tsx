import { PressScale } from '../ui/PressScale';
import { MOTION } from '../ui/motion';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { confirmNative } from '../ui/confirm';
import { Pressable } from '../ui/Press';
import { SheetModal, SheetOutside, SheetPanel, SheetScrim, SheetScroll } from '../ui/Sheet';
import { ToastIn } from '../ui/Toast';
import {
  FIRM_SEARCH_MIN,
  ROLE_LABEL,
  SWITCH_NONE,
  SWITCH_SEARCH,
  SWITCH_TITLE,
  SWITCH_TOAST_MS,
  SWITCHING,
  firmMatches,
  firmRows,
  partnerCountText,
  switchConfirmText,
  type FirmRowView,
  type Me,
} from '@mygronext/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../account/icons';
import { fontFamily, r, t, TARGET } from '../theme';
import { SHEET_MAX, sheetAsideMax } from '../ui/layout';
import { useStatusCorner } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 433 (Switch firm, review point 81; amends Ruling 432(a) and (c)): the firm's name is the
 * control. On the strip's screens one slim line, "Ordering for: <firm> ▾" ("Showing:" on the
 * orders, Outstanding and Documents), replaces the "Deliver to" row. With two or more Business
 * Partners it opens the "Switch Business Partner" sheet (Ruling 446); with one it is the name
 * only, nothing to tap.
 */

const GREY = '#565959';
const INK = '#0F1111';

/** The line: 36 pt high, a 44 pt tap area, a 16 pt building, the label and the bold name. */
export function OrderingForRow({
  label,
  name,
  onPress,
  right,
}: {
  label: string;
  name: string;
  /** Set for 2+ firms; none for one firm (no ▾, nothing to tap). */
  onPress?: () => void;
  right?: ReactNode;
}) {
  const body = (
    <>
      <Icon name="building" size={16} color={t.ink700} />
      <Text style={f.lineText} numberOfLines={1}>
        <Text style={f.lineLabel}>{label} </Text>
        <Text style={f.lineName}>{name}</Text>
      </Text>
      {onPress && (
        <View style={f.caret}>
          <Icon name="chevron" size={12} color={t.ink700} />
        </View>
      )}
    </>
  );
  return (
    <View style={f.line}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${name}. ${SWITCH_TITLE}`}
          hitSlop={{ top: 4, bottom: 4 }}
          onPress={onPress}
          style={({ pressed }) => [f.lineMain, pressed && pressedFx]}
        >
          {body}
        </Pressable>
      ) : (
        <View style={f.lineMain} accessible accessibilityLabel={`${label} ${name}`}>
          {body}
        </View>
      )}
      {right}
    </View>
  );
}

/** The words a row is read out as: the name, the city and code, the role, and "current". */
const rowLabel = (x: FirmRowView) =>
  [x.name, x.sub, x.role, x.current ? 'current' : ''].filter(Boolean).join(', ');

/**
 * The role as plain grey words after a small dot (Ruling 452: no badge). The dot is drawn, not
 * typed, so a screen reader reads the code and the role, not "dot".
 */
function RoleText({ role }: { role: string }) {
  return (
    <>
      <View style={f.dot} />
      <Text style={f.rowSub}>{role}</Text>
    </>
  );
}

/**
 * One "Switch Business Partner" row (Ruling 446; Ruling 452, owner 26-11 "looks like AI slop":
 * a row of one plain list, parted by a hairline, no tile, no badge, no tint): 56 pt or more, the
 * 15 pt name on two lines at most, "code · role" in grey under it; the current one with ✓
 * "Current", the tapped one "Switching…", the others a grey chevron. Pure.
 */
export function FirmRow({
  row,
  busy,
  switching,
  onPick,
  first = false,
}: {
  row: FirmRowView;
  busy: boolean;
  /** This row is the one being switched to. */
  switching: boolean;
  onPick: (r: FirmRowView) => void;
  /** The first row draws no hairline above it. */
  first?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rowLabel(row)}
      accessibilityState={{ selected: row.current, disabled: row.current || busy, busy: switching }}
      disabled={row.current || busy}
      onPress={() => onPick(row)}
      android_ripple={{ color: t.btnSecondaryPressed }}
      style={({ pressed }) => [
        f.row,
        pressed && f.rowPressed,
        busy && !row.current && !switching && f.rowWait,
      ]}
    >
      {!first && <View style={f.hair} />}
      <View style={f.grow}>
        <Text style={f.rowName} numberOfLines={2}>
          {row.name}
        </Text>
        {(row.sub !== '' || row.role !== '') && (
          <View style={f.meta}>
            {row.sub !== '' && <Text style={f.rowSub}>{row.sub}</Text>}
            {row.role !== '' &&
              (row.sub !== '' ? (
                <RoleText role={row.role} />
              ) : (
                <Text style={f.rowSub}>{row.role}</Text>
              ))}
          </View>
        )}
      </View>
      {row.current ? (
        <View style={f.current}>
          <Icon name="check" size={18} color={t.green700} />
          <Text style={f.currentText}>Current</Text>
        </View>
      ) : switching ? (
        <View style={f.current}>
          <ActivityIndicator size="small" color={t.ink700} />
          <Text style={f.busyText}>{SWITCHING}</Text>
        </View>
      ) : (
        <Icon name="chevron" size={16} color={t.ink500} />
      )}
    </Pressable>
  );
}

export interface FirmSheetView {
  rows: FirmRowView[];
  /** How many Business Partners the person has (the line under the title). */
  count: number;
  search: boolean;
  term: string;
  /** The question while the cart has items; null shows the list. */
  ask: string | null;
  busy: boolean;
  /** The row being switched to while busy. */
  target: string | null;
  error: string;
  /** The home bar's height (safe area), kept clear under the last row. */
  bottom: number;
  /** Ruling 483: on a wide window the sheet sits in the window's right half, this wide at most. */
  aside?: number;
}

/** The sheet's inside, hook-free (for tests): the grab, the head, the search, the rows or the question. */
export function FirmSheetBody({
  v,
  onTerm,
  onPick,
  onSwitch,
  onStay,
  onClose,
}: {
  v: FirmSheetView;
  onTerm: (s: string) => void;
  onPick: (r: FirmRowView) => void;
  onSwitch: () => void;
  onStay: () => void;
  onClose: () => void;
}) {
  const shown = v.rows.filter((x) => firmMatches(x, v.term));
  return (
    <SheetPanel
      style={[
        f.sheet,
        v.aside !== undefined && { alignSelf: 'flex-end', maxWidth: v.aside },
        { paddingBottom: v.bottom + 16 },
      ]}
      onClose={onClose}
      handle={false}
      accessibilityViewIsModal
    >
      <View style={f.grab} testID="fs-grab" />
      <View style={f.head}>
        <View style={f.grow}>
          <Text style={f.title} accessibilityRole="header">
            {SWITCH_TITLE}
          </Text>
          <Text style={f.lede}>{partnerCountText(v.count)}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          style={({ pressed }) => [f.close, pressed && pressedFx]}
        >
          <Icon name="close" size={20} color={t.ink700} />
        </Pressable>
      </View>
      {v.ask !== null ? (
        <View style={f.ask}>
          <Text style={f.askText}>{v.ask}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: v.busy, disabled: v.busy }}
            disabled={v.busy}
            onPress={onSwitch}
            style={({ pressed }) => [f.btn, f.btnYellow, pressed && pressedFx]}
          >
            <Text style={f.btnText}>{v.busy ? SWITCHING : 'Switch'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onStay}
            style={({ pressed }) => [f.btn, f.btnWhite, pressed && pressedFx]}
          >
            <Text style={f.btnText}>Stay</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {v.search && (
            <View style={f.search}>
              <Icon name="search" size={18} color={t.ink700} />
              <TextInput
                value={v.term}
                onChangeText={onTerm}
                placeholder={SWITCH_SEARCH}
                accessibilityLabel={SWITCH_SEARCH}
                autoCorrect={false}
                style={f.searchInput}
              />
            </View>
          )}
          <SheetScroll keyboardShouldPersistTaps="handled" contentContainerStyle={f.list}>
            {shown.map((x, i) => (
              <FirmRow
                key={x.id}
                first={i === 0}
                row={x}
                busy={v.busy}
                switching={v.busy && v.target === x.id}
                onPick={onPick}
              />
            ))}
            {shown.length === 0 && <Text style={f.none}>{SWITCH_NONE}</Text>}
          </SheetScroll>
        </>
      )}
      {v.error !== '' && (
        <View style={f.error} accessibilityRole="alert">
          <Icon name="alert" size={18} color={t.red700} />
          <Text style={f.errorText}>{v.error}</Text>
        </View>
      )}
    </SheetPanel>
  );
}

/**
 * Ruling 446 (owner 26-11-2026: "Switch firm in You is not looking proper"; redoes Ruling 433's
 * sheet): "Switch Business Partner" as a bottom sheet (React Native's own Modal: no new
 * dependency), in the manner of Amazon's "Switch accounts". Closes by ✕, a tap outside or Back;
 * scrolls inside at 85% of the screen and keeps clear of the home bar. A tap switches at once, or
 * with `items` in the cart asks first (the badge's number); the cart stays saved for its
 * Business Partner.
 */
export function FirmSheet({
  me,
  items,
  busy,
  error,
  onPick,
  onClose,
}: {
  me: Me;
  items: number;
  busy: boolean;
  error: string;
  onPick: (firm: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  const [term, setTerm] = useState('');
  const [asking, setAsking] = useState<FirmRowView | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  // Ruling 500: on the Duo a bottom sheet runs to the screen edge (the clock is at the top)
  const sheetRight = useStatusCorner() > 0 ? 0 : insets.right;
  const rows = firmRows(me.firms, me.firm.id);
  const go = (x: FirmRowView) => {
    setTarget(x.id);
    onPick(x);
  };
  const v: FirmSheetView = {
    rows,
    count: rows.length,
    search: rows.length >= FIRM_SEARCH_MIN,
    term,
    ask: asking ? switchConfirmText(items, me.firm.name, asking.name) : null,
    busy,
    target,
    error,
    bottom: insets.bottom,
    aside: sheetAsideMax(useWindowDimensions().width, sheetRight),
  };
  return (
    <SheetModal onRequestClose={onClose}>
      <SheetScrim style={[f.scrim, { paddingLeft: insets.left, paddingRight: sheetRight }]}>
        <SheetOutside style={f.outside} onClose={onClose} />
        <FirmSheetBody
          v={v}
          onTerm={setTerm}
          onPick={(x) => {
            if (items === 0) return go(x);
            // native feel: the phone's own dialog; the in-sheet question on the web build
            const asked = confirmNative({
              title: 'Switch store?',
              message: switchConfirmText(items, me.firm.name, x.name),
              ok: 'Switch',
              cancel: 'Stay',
              onOk: () => go(x),
            });
            if (!asked) setAsking(x);
          }}
          onSwitch={() => asking && go(asking)}
          onStay={() => setAsking(null)}
          onClose={onClose}
        />
      </SheetScrim>
    </SheetModal>
  );
}

/**
 * Ruling 446: You's Business Partner row under the hello (2+ only; one sees the name in the
 * hello and nothing to tap, Ruling 433). Ruling 452: a plain white row, no tile or badge: a grey
 * "Business Partner", the name on two lines at most, "code · role" in grey, and "Switch ›" in the
 * link colour; it opens the same sheet. Pure.
 */
export function PartnerCard({
  me,
  onPress,
}: {
  me: Pick<Me, 'firm' | 'role'>;
  onPress: () => void;
}) {
  const role = ROLE_LABEL[me.role];
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="button"
      accessibilityLabel={`Business Partner: ${me.firm.name}, ${me.firm.code}, ${role}. ${SWITCH_TITLE}`}
      onPress={onPress}
      android_ripple={{ color: t.btnSecondaryPressed }}
      style={({ pressed }) => [f.card, pressed && f.rowPressed]}
    >
      <View style={f.grow}>
        <Text style={f.cardLabel}>Business Partner</Text>
        <Text style={f.cardName} numberOfLines={2}>
          {me.firm.name}
        </Text>
        <View style={f.meta}>
          <Text style={f.rowSub}>{me.firm.code}</Text>
          <RoleText role={role} />
        </View>
      </View>
      <View style={f.cardGo}>
        <Text style={f.cardGoText}>Switch</Text>
        <Icon name="chevron" size={14} color={t.link} />
      </View>
    </PressScale>
  );
}

// ---------------------------------------------------------------- the toast
// The signed-in tree is dropped and drawn again for the new firm (Ruling 136), so the toast's
// text lives outside it.
let toast: { text: string; firmId: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const tell = () => subs.forEach((x) => x());
export function showFirmToast(text: string, firmId: string): void {
  toast = { text, firmId };
  clearTimeout(timer);
  timer = setTimeout(clearFirmToast, SWITCH_TOAST_MS);
  tell();
  AccessibilityInfo.announceForAccessibility(text);
}
export function clearFirmToast(): void {
  clearTimeout(timer);
  toast = null;
  tell();
}
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => subs.delete(fn);
};

/** "Now ordering for <firm>", 4 seconds, just above the tab bar. Pure body for tests. */
export function FirmToastView({
  text,
  left = 0,
  right = 0,
  bottom,
}: {
  text: string;
  /** Ruling 471: the left safe area, or the navigation rail's width; the right safe area. */
  left?: number;
  right?: number;
  /** Replaces the phone's 72 pt (above the bottom tab bar) when there is no bottom bar. */
  bottom?: number;
}) {
  return (
    <View
      style={[
        f.toast,
        left > 0 && { left: 16 + left },
        right > 0 && { right: 16 + right },
        bottom !== undefined && { bottom },
      ]}
      accessibilityLiveRegion="polite"
      pointerEvents="none"
    >
      <Icon name="check" size={18} color={t.green700} />
      <Text style={f.toastText}>{text}</Text>
    </View>
  );
}

export function FirmToast({
  firmId,
  ...place
}: {
  firmId: string;
  left?: number;
  right?: number;
  bottom?: number;
}) {
  const x = useSyncExternalStore(subscribe, () => toast);
  const on = x !== null && x.firmId === firmId;
  // Ruling 553: it rises in and sinks away (ToastIn keeps the last words while it goes)
  return (
    <ToastIn show={on} style={StyleSheet.absoluteFill}>
      {on ? <FirmToastView text={x.text} {...place} /> : null}
    </ToastIn>
  );
}

const f = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    // Owner 27-11 (Amazon's "Deliver to" line): 40 pt, white, an 18 pt icon and 14 pt words
    // Home preview (owner 11-12-2026): one small line under the search, in the white header
    minHeight: 36,
    paddingLeft: 16,
    paddingRight: 4,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  lineMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  lineText: { flexShrink: 1, fontSize: 13 },
  lineLabel: { fontFamily: fontFamily.regular, fontSize: 13, color: GREY },
  lineName: { fontFamily: fontFamily.semibold, fontSize: 13, color: INK },
  caret: { transform: [{ rotate: '90deg' }] },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '85%',
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    paddingTop: 8,
    borderTopLeftRadius: r.sheet,
    borderTopRightRadius: r.sheet,
    backgroundColor: t.surface,
  },
  grab: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    marginBottom: 4,
    borderRadius: 2,
    backgroundColor: t.line300,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingLeft: 16,
    paddingRight: 4,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  title: {
    marginTop: 10,
    fontFamily: fontFamily.semibold,
    fontSize: 18,
    lineHeight: 22,
    color: INK,
  },
  lede: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 13, color: GREY },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.search,
  },
  searchInput: { flex: 1, fontFamily: fontFamily.regular, fontSize: 16, color: INK },
  grow: { flex: 1, minWidth: 0 },
  list: { paddingBottom: 4 },
  // Ruling 452: one plain list; a hairline inset to the words parts the rows
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: t.surface,
  },
  rowPressed: { backgroundColor: t.btnSecondaryPressed },
  rowWait: { opacity: 0.5 },
  hair: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.line300,
  },
  rowName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: INK },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2 },
  rowSub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: GREY },
  dot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: GREY },
  current: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  currentText: { fontFamily: fontFamily.medium, fontSize: 13, color: t.ink700 },
  busyText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  none: { paddingVertical: 16, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 12,
    paddingVertical: 12,
    paddingLeft: 16,
    paddingRight: 12,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  cardLabel: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: GREY },
  cardName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: INK },
  cardGo: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: TARGET },
  cardGoText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.link },
  ask: { gap: 10, paddingHorizontal: 16, paddingTop: 0 },
  askText: {
    marginBottom: 6,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: INK,
  },
  btn: {
    minHeight: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    borderWidth: 1,
  },
  btnYellow: { backgroundColor: t.btnPrimary, borderColor: '#FCD200' },
  btnWhite: { backgroundColor: t.btnSecondary, borderColor: t.btnSecondaryEdge },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: INK },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: t.red50,
  },
  errorText: {
    flex: 1,
    fontFamily: fontFamily.medium,
    fontSize: 14,
    lineHeight: 20,
    color: t.red700,
  },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  toastText: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: INK },
});
