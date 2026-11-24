import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  FIRM_SEARCH_MIN,
  SWITCH_TOAST_MS,
  firmMatches,
  firmRows,
  switchConfirmText,
  type FirmRowView,
  type Me,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, r, t, TARGET } from '../theme';

/**
 * Ruling 433 (Switch firm, review point 81; amends Ruling 432(a) and (c)): the firm's name is the
 * control. On the strip's screens one slim line, "Ordering for: <firm> ▾" ("Showing:" on the
 * orders, Outstanding and Documents), replaces the "Deliver to" row. With two or more firms it
 * opens the "Choose firm" bottom sheet; with one it is the name only, nothing to tap.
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
          <Icon name="chevron" size={14} color={t.ink700} />
        </View>
      )}
    </>
  );
  return (
    <View style={f.line}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${name}. Choose firm`}
          hitSlop={{ top: 4, bottom: 4 }}
          onPress={onPress}
          style={f.lineMain}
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

/** One "Choose firm" row: 56 pt or more, the 15 pt bold name, "City · Code" under it. Pure. */
export function FirmRow({
  row,
  busy,
  onPick,
}: {
  row: FirmRowView;
  busy: boolean;
  onPick: (r: FirmRowView) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}${row.sub ? `, ${row.sub}` : ''}${row.current ? ', current' : ''}`}
      accessibilityState={{ selected: row.current, disabled: row.current || busy }}
      disabled={row.current || busy}
      onPress={() => onPick(row)}
      style={f.row}
    >
      <View style={f.grow}>
        <Text style={f.rowName}>{row.name}</Text>
        {row.sub !== '' && <Text style={f.rowSub}>{row.sub}</Text>}
      </View>
      {row.current && (
        <View style={f.current}>
          <Icon name="check" size={18} color={t.green700} />
          <Text style={f.currentText}>Current</Text>
        </View>
      )}
    </Pressable>
  );
}

export interface FirmSheetView {
  rows: FirmRowView[];
  search: boolean;
  term: string;
  /** The question while the cart has items; null shows the list. */
  ask: string | null;
  busy: boolean;
  error: string;
}

/** The sheet's inside, hook-free (for tests): the head, the search, the rows or the question. */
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
    <View style={f.sheet} accessibilityViewIsModal>
      <View style={f.head}>
        <Text style={f.title} accessibilityRole="header">
          Choose firm
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          style={f.close}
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
            style={[f.btn, f.btnYellow]}
          >
            <Text style={f.btnText}>Switch</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onStay} style={[f.btn, f.btnWhite]}>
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
                placeholder="Search your firms"
                accessibilityLabel="Search your firms"
                autoCorrect={false}
                style={f.searchInput}
              />
            </View>
          )}
          <ScrollView keyboardShouldPersistTaps="handled">
            {shown.map((x) => (
              <FirmRow key={x.id} row={x} busy={v.busy} onPick={onPick} />
            ))}
            {shown.length === 0 && <Text style={f.none}>No firm matches.</Text>}
          </ScrollView>
        </>
      )}
      {v.error !== '' && (
        <Text style={f.error} accessibilityRole="alert">
          {v.error}
        </Text>
      )}
    </View>
  );
}

/**
 * "Choose firm" as a bottom sheet (React Native's own Modal: no new dependency). Closes by ✕, a
 * tap outside or Back; scrolls inside at 80% of the screen. With `items` in the cart it asks
 * first (the badge's number); the cart stays saved for its firm.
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
  const rows = firmRows(me.firms, me.firm.id);
  const v: FirmSheetView = {
    rows,
    search: rows.length >= FIRM_SEARCH_MIN,
    term,
    ask: asking ? switchConfirmText(items, me.firm.name, asking.name) : null,
    busy,
    error,
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={f.scrim}>
        <Pressable accessibilityLabel="Close" style={f.outside} onPress={onClose} />
        <FirmSheetBody
          v={v}
          onTerm={setTerm}
          onPick={(x) => (items > 0 ? setAsking(x) : onPick(x))}
          onSwitch={() => asking && onPick(asking)}
          onStay={() => setAsking(null)}
          onClose={onClose}
        />
      </View>
    </Modal>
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
export function FirmToastView({ text }: { text: string }) {
  return (
    <View style={f.toast} accessibilityLiveRegion="polite" pointerEvents="none">
      <Icon name="check" size={18} color={t.green700} />
      <Text style={f.toastText}>{text}</Text>
    </View>
  );
}

export function FirmToast({ firmId }: { firmId: string }) {
  const x = useSyncExternalStore(subscribe, () => toast);
  if (x === null || x.firmId !== firmId) return null;
  return <FirmToastView text={x.text} />;
}

const f = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 4,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  lineMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  lineText: { flexShrink: 1, fontSize: 13 },
  lineLabel: { fontFamily: fontFamily.regular, fontSize: 13, color: GREY },
  lineName: { fontFamily: fontFamily.bold, fontSize: 13, color: INK },
  caret: { transform: [{ rotate: '90deg' }] },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '80%',
    paddingBottom: 24,
    borderTopLeftRadius: r.sheet,
    borderTopRightRadius: r.sheet,
    backgroundColor: t.surface,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 4,
    paddingTop: 4,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 17, color: INK },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 8,
  },
  searchInput: { flex: 1, fontFamily: fontFamily.regular, fontSize: 16, color: INK },
  grow: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  rowName: { fontFamily: fontFamily.bold, fontSize: 15, color: INK },
  rowSub: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 13, color: GREY },
  current: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  currentText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.green700 },
  none: { padding: 16, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  ask: { gap: 10, paddingHorizontal: 16, paddingTop: 8 },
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
    paddingHorizontal: 16,
    paddingTop: 8,
    fontFamily: fontFamily.regular,
    fontSize: 14,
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
