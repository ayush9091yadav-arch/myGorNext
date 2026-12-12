import { TEXT_CAP } from '../ui/ds';
import { PressScale } from '../ui/PressScale';
import { SwapIn } from '../ui/Fill';
import { useContext, useState, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { Band } from '../ui/Bleed';
import { LINE_MAX_UNITS, ORDER_STATE_LABELS, type OrderState } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { fontFamily, r, t, TARGET } from '../theme';
import { card, cardPad, type, pressedFx } from '../ui/ds';
import { select, tap, warning } from '../haptics';
import { OrderingContext, keptOnPhone } from './context';
import { cartBadge, clampUnits, stateTone, typedUnits } from './model';
import { actionMaxNow } from '../ui/useLayout';

/**
 * The ordering screens' building blocks (plan 13): the units stepper, the two buttons (gold "Add
 * to cart", amber for the next step, both with black text, as the account screens' one button
 * colour), the cart button in the band and the state badge. Patterns from large shops, the
 * GroNext palette and Inter; light mode only.
 */

/**
 * − 3 +: 1 to 50 units (Ruling 243), never a stock figure. Review P1 point 9: the number can be
 * typed (held to the same range on submit); with `min` 0 (a card's line in the cart) the − at 1
 * and a typed 0 give 0, which the caller takes as "remove the line". `wide` fills its row (a card).
 */
export function Stepper({
  units,
  onUnits,
  disabled = false,
  label = 'Units',
  min = 1,
  wide = false,
  onDelete,
  deleteLabel = 'Remove from cart',
}: {
  units: number;
  onUnits: (n: number) => void;
  disabled?: boolean;
  label?: string;
  min?: 0 | 1;
  wide?: boolean;
  /** Owner 27-11 (Amazon cart): at 1 the − is a bin that deletes the line. */
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  const bin = onDelete !== undefined && units <= 1;
  const less = disabled || (units <= min && !bin);
  const more = disabled || units >= LINE_MAX_UNITS;
  const commit = (raw: string) => {
    const n = typedUnits(raw, units, min);
    if (n !== units) onUnits(n);
  };
  return (
    <View style={[o.stepper, wide && o.stepWide]} accessibilityLabel={`${label}: ${units}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          bin ? deleteLabel : min === 0 && units <= 1 ? 'Remove from cart' : 'One unit less'
        }
        accessibilityState={{ disabled: less }}
        disabled={less}
        onPress={
          bin
            ? () => {
                tap();
                onDelete?.();
              }
            : () => {
                // native feel: a units step is a selection tick (Taptic / Android segment tick)
                select();
                onUnits(min === 0 && units <= 1 ? 0 : clampUnits(units - 1));
              }
        }
        style={({ pressed }) => [o.stepBtn, less && o.stepOff, pressed && pressedFx]}
      >
        {bin ? (
          <Icon name="trash" size={20} />
        ) : (
          <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={o.stepSign}>
            −
          </Text>
        )}
      </Pressable>
      {/* uncontrolled: a new figure from the cart remounts it (key) */}
      <TextInput
        key={units}
        defaultValue={String(units)}
        accessibilityLabel="Units"
        keyboardType="number-pad"
        returnKeyType="done"
        maxLength={2}
        selectTextOnFocus
        editable={!disabled}
        onEndEditing={(e) => commit(e.nativeEvent.text)}
        onSubmitEditing={(e) => commit(e.nativeEvent.text)}
        style={[o.stepValue, wide && o.grow]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="One unit more"
        accessibilityState={{ disabled: more }}
        disabled={more}
        onPress={() => {
          select();
          onUnits(clampUnits(units + 1));
        }}
        style={({ pressed }) => [o.stepBtn, more && o.stepOff, pressed && pressedFx]}
      >
        <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={o.stepSign}>
          +
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * A full-width button (Ruling 410, Amazon-style). The button rule (review P1, Ruling 432, web and
 * phone): `gold` (t.btnPrimary, yellow) is every main action and the default; `amber` (t.btnBuy,
 * orange-yellow) only the final step of an order, "Send order request"; `plain` is the white
 * secondary button with a grey edge. The tone names are kept for the screens that use them.
 */
export function Btn({
  label,
  onPress,
  tone = 'gold',
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  tone?: 'gold' | 'amber' | 'plain';
  busy?: boolean;
  disabled?: boolean;
}) {
  const off = disabled || busy;
  const maxW = actionMaxNow();
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        o.btn,
        tone === 'gold' ? o.gold : tone === 'amber' ? o.amber : o.plain,
        pressed && (tone === 'gold' ? o.goldOn : tone === 'amber' ? o.amberOn : o.plainOn),
        off && o.off,
        // Ruling 483: a wide window holds a button to ACTION_MAX, at the left of its column
        maxW !== undefined && { maxWidth: maxW },
      ]}
    >
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={o.btnText}>
        {label}
      </Text>
    </PressScale>
  );
}

/** The product page's block, hook-free: the stepper, Add to cart and what happened. */
export function AddToCartView({
  units,
  onUnits,
  onAdd,
  busy,
  note,
  onCart,
}: {
  units: number;
  onUnits: (n: number) => void;
  onAdd: () => void;
  busy: boolean;
  /** After an add: "Added to cart" with a link to it, or the words of what went wrong. */
  note: { ok: boolean; text: string } | null;
  onCart: () => void;
}) {
  return (
    <View style={o.add} accessibilityLabel="Add to cart">
      <View style={o.addRow}>
        <Stepper units={units} onUnits={onUnits} disabled={busy} />
        <View style={o.grow}>
          <Btn label={busy ? 'Adding…' : 'Add to cart'} tone="gold" busy={busy} onPress={onAdd} />
        </View>
      </View>
      {note && (
        <View style={o.addNote} accessibilityLiveRegion="polite">
          {note.ok && <Icon name="check" size={18} color={t.green700} />}
          <Text style={[o.noteText, !note.ok && o.bad]}>{note.text}</Text>
          {note.ok && (
            <Pressable accessibilityRole="link" onPress={onCart} hitSlop={6}>
              <Text style={o.link}>Go to cart</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** The stateful block for a product with a price (only while ordering is on). */
export function AddToCart({ productId }: { productId: string }) {
  const ordering = useContext(OrderingContext);
  const [units, setUnits] = useState(1);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!ordering) return null;
  const onAdd = async () => {
    if (busy) return;
    tap();
    setBusy(true);
    setNote(null);
    const problem = await ordering.add(productId, units);
    const kept = keptOnPhone(problem);
    if (problem !== null && !kept) warning();
    setBusy(false);
    // Deep review F2: "Added to cart" only when the cart has it; kept on the phone says so.
    setNote(problem === null ? { ok: true, text: 'Added to cart' } : { ok: kept, text: problem });
  };
  return (
    <AddToCartView
      units={units}
      onUnits={setUnits}
      onAdd={() => void onAdd()}
      busy={busy}
      note={note}
      onCart={() => ordering.open({ name: 'cart' })}
    />
  );
}

/** One unit to the cart from a card (Bought before, an offer's or a bundle list's products). */
export function QuickAdd({
  productId,
  name,
  big = false,
}: {
  productId: string;
  name: string;
  /** Ruling 424: the product page's sticky bar (44 tall, 15px words). */
  big?: boolean;
}) {
  const ordering = useContext(OrderingContext);
  const [state, setState] = useState<'idle' | 'busy' | 'added' | 'kept' | 'failed'>('idle');
  const [lineBusy, setLineBusy] = useState(false);
  const [lineNote, setLineNote] = useState<string | null>(null);
  if (!ordering) return null;
  // Review P1 point 9: once the product is in the cart a card shows its line's stepper (the
  // product page's sticky bar keeps its button)
  const line = big ? null : ordering.lineOf(productId);
  if (line) {
    const onUnits = async (n: number) => {
      if (lineBusy) return;
      setLineBusy(true);
      setLineNote(null);
      const problem = await ordering.setUnits(line.id, n);
      if (problem !== null) warning();
      setLineBusy(false);
      setLineNote(problem);
      if (n === 0) setState('idle');
    };
    return (
      <CardStepperView
        units={line.units}
        name={name}
        busy={lineBusy}
        note={lineNote}
        onUnits={(n) => void onUnits(n)}
      />
    );
  }
  const onAdd = async () => {
    if (state === 'busy') return;
    tap();
    setState('busy');
    const problem = await ordering.add(productId, 1);
    const kept = keptOnPhone(problem);
    if (problem !== null && !kept) warning();
    setState(problem === null ? 'added' : kept ? 'kept' : 'failed');
  };
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={`Add ${name} to cart`}
      accessibilityState={{ busy: state === 'busy' }}
      onPress={() => void onAdd()}
      hitSlop={big ? undefined : { top: 4, bottom: 4 }}
      style={({ pressed }) => [
        o.quick,
        big && o.quickBig,
        pressed && o.quickOn,
        (state === 'added' || state === 'kept') && o.quickDone,
      ]}
    >
      <SwapIn swap={state}>
        <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[o.quickText, big && o.quickBigText]}>
          {state === 'busy'
            ? 'Adding…'
            : state === 'added'
              ? 'Added ✓'
              : state === 'kept'
                ? 'Saved ✓'
                : state === 'failed'
                  ? 'Try again'
                  : 'Add to cart'}
        </Text>
      </SwapIn>
    </PressScale>
  );
}

/** Review P1 point 9: a card's line in the cart, hook-free: the stepper and what went wrong. */
export function CardStepperView({
  units,
  name,
  busy,
  note,
  onUnits,
}: {
  units: number;
  name: string;
  busy: boolean;
  note: string | null;
  onUnits: (n: number) => void;
}) {
  return (
    <View style={o.cardStep}>
      <Stepper
        units={units}
        onUnits={onUnits}
        disabled={busy}
        min={0}
        wide
        label={`Units of ${name} in your cart`}
      />
      {note && (
        <Text style={[o.small, o.bad]} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </View>
  );
}

/** The cart in the band, with the units on a gold badge. */
export function CartButton({ units, onPress }: { units: number; onPress: () => void }) {
  const badge = cartBadge(units);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `Cart, ${units} ${units === 1 ? 'unit' : 'units'}` : 'Cart'}
      onPress={onPress}
      style={({ pressed }) => [o.cartBtn, pressed && pressedFx]}
    >
      <Icon name="cart" size={24} />
      {badge && (
        <View style={o.cartBadge} importantForAccessibility="no-hide-descendants">
          <Text style={o.cartBadgeText}>{badge}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** Ruling 397: grey waiting, amber part-way or on hold, green approved, green + check billed, red declined. */
const TONE = {
  grey: { bg: t.noteBg, fg: t.ink700 },
  amber: { bg: t.amber100, fg: t.amber800 },
  green: { bg: t.green50, fg: t.green700 },
  billed: { bg: t.green50, fg: t.green700 },
  red: { bg: t.red50, fg: t.red700 },
} as const;

/** The state of an order as a chip ("Being approved", "Declined by GroNext"). */
export function StateBadge({ state }: { state: OrderState }) {
  const tone = stateTone(state);
  const c = TONE[tone];
  return (
    <View style={[o.badge, o.badgeRow, { backgroundColor: c.bg }]} testID={`chip-${tone}`}>
      {tone === 'billed' && <Icon name="check" size={14} color={c.fg} />}
      <Text style={[o.badgeText, { color: c.fg }]}>{ORDER_STATE_LABELS[state]}</Text>
    </View>
  );
}

/** A white block between the floor bands. */
export function Block({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <Band style={o.block} accessibilityLabel={label}>
      {children}
    </Band>
  );
}

/** "Label ……… value" on one row. */
export function Row({ k, v, strong = false }: { k: string; v: string; strong?: boolean }) {
  return (
    <View style={o.row}>
      <Text style={[o.rowKey, strong && o.strong]}>{k}</Text>
      <Text style={[o.rowVal, strong && o.strong]}>{v}</Text>
    </View>
  );
}

export const o = StyleSheet.create({
  grow: { flex: 1 },
  // Ruling 424: the phone buy block: stepper 112 x 48, the button fills the rest (48 tall)
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: 112,
    height: 48,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  stepBtn: { width: 40, height: 46, alignItems: 'center', justifyContent: 'center' },
  stepOff: { opacity: 0.35 },
  // review P1 point 9: a card's stepper takes the Add to cart button's place (44 tall)
  stepWide: { width: '100%', height: TARGET, borderRadius: r.pill },
  cardStep: { marginTop: 6, gap: 4 },
  stepSign: { fontFamily: fontFamily.semibold, fontSize: 20, color: t.ink900 },
  stepValue: {
    minWidth: 28,
    padding: 0,
    textAlign: 'center',
    fontFamily: fontFamily.semibold,
    fontSize: 16,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  btn: {
    minHeight: TARGET + 6,
    paddingHorizontal: 20,
    borderRadius: r.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gold: { backgroundColor: t.btnPrimary },
  goldOn: { backgroundColor: t.btnPrimaryPressed },
  amber: { backgroundColor: t.btnBuy },
  amberOn: { backgroundColor: t.btnBuyPressed },
  plain: { backgroundColor: t.btnSecondary, borderWidth: 1, borderColor: t.btnSecondaryEdge },
  // owner 12-12-2026: no grey press tint
  plainOn: {},
  off: { opacity: 0.55 },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.btnText },
  add: { marginTop: 16, gap: 10 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  addNote: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  noteText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  bad: { color: t.red700 },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  small: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  // owner 27-11 (Amazon): a 36 pt yellow pill, 14 pt words; its hitSlop keeps a 44 pt target
  quick: {
    minHeight: 36,
    marginTop: 8,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickOn: { backgroundColor: t.btnPrimaryPressed },
  quickBig: { minHeight: 44, marginTop: 0, paddingHorizontal: 20 },
  // (the sticky bar's button stays 44)
  quickBigText: { fontSize: 15 },
  quickDone: { backgroundColor: t.green50 },
  quickText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.btnText },
  cartBtn: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  cartBadge: {
    position: 'absolute',
    top: 4,
    right: 2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: t.gold400,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadgeText: { fontFamily: fontFamily.bold, fontSize: 12, color: t.ink900 },
  badge: {
    alignSelf: 'flex-start',
    height: 24,
    paddingHorizontal: 8,
    borderRadius: r.badge,
    justifyContent: 'center',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  badgeText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  // redesign 09-12: a block is the app's card (ui/ds.ts)
  block: { ...card, ...cardPad },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  rowKey: { flexShrink: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink600 },
  rowVal: {
    fontFamily: fontFamily.medium,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  strong: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  title: { ...type.display },
  h2: { marginBottom: 10, ...type.section },
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
  sub: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.ink600 },
  error: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20, color: t.red700 },
  scroll: { flex: 1, backgroundColor: t.floor },
  gap: { gap: 8, paddingBottom: 24 },
  // a tab's own page title: an edge-to-edge white bar with one hairline, like the page head
  head: {
    backgroundColor: t.surface,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
});
