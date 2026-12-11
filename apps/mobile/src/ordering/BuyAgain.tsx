import { PressScale } from '../ui/PressScale';
import { useContext, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { buyAgainSummary, type BuyAgain } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { tap, warning } from '../haptics';
import { fontFamily, r, t, TARGET } from '../theme';
import { errorText, orderingApi } from './api';
import { OrderingContext, type Ordering } from './context';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 406: Buy again on an order row, an order line and an invoice. The API adds what is still
 * in the catalogue and answers the cart with what it added and skipped; the summary says so
 * ("4 items added · 1 no longer listed", never a stock word), with "Go to cart" once something
 * was added. Shown only while ordering is on for this person (OrderingContext non-null).
 */
export type BuyAgainNote = { ok: boolean; text: string };

/** One Buy again: the call, the cart kept, the words; a tap on press, a warning on an error. */
export async function runBuyAgain(
  body: BuyAgain,
  ordering: Pick<Ordering, 'setCart'>,
): Promise<BuyAgainNote> {
  tap();
  try {
    const x = await orderingApi.buyAgain(body);
    ordering.setCart(x);
    if (x.added === 0) warning();
    return { ok: x.added > 0, text: buyAgainSummary(x.added, x.skipped) };
  } catch (err) {
    warning();
    return { ok: false, text: errorText(err) };
  }
}

/** The button, the summary and "Go to cart", hook-free. `compact`: the small one on a line. */
export function BuyAgainView({
  label = 'Buy again',
  a11y,
  busy,
  note,
  onPress,
  onCart,
  compact = false,
}: {
  label?: string;
  /** What a screen reader says for the button (e.g. "Buy Nova Book again"). */
  a11y?: string;
  busy: boolean;
  note: BuyAgainNote | null;
  onPress: () => void;
  onCart: () => void;
  compact?: boolean;
}) {
  return (
    <View style={compact ? b.rowCompact : b.row}>
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={a11y ?? label}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [compact ? b.small : b.btn, pressed && b.on, busy && b.off]}
      >
        <Icon name="cart" size={compact ? 16 : 18} color={t.btnText} />
        <Text style={compact ? b.smallText : b.btnText}>{busy ? 'Adding…' : label}</Text>
      </PressScale>
      {note && (
        <View style={b.note}>
          <Text
            style={[b.noteText, !note.ok && b.bad]}
            accessibilityRole={note.ok ? undefined : 'alert'}
            accessibilityLiveRegion="polite"
          >
            {note.text}
          </Text>
          {note.ok && (
            <Pressable
              accessibilityRole="link"
              onPress={onCart}
              style={({ pressed }) => [b.cart, pressed && pressedFx]}
              hitSlop={6}
            >
              <Text style={b.link}>Go to cart</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** The stateful Buy again; nothing when this person may not order. */
export function BuyAgainButton({
  body,
  label,
  a11y,
  compact,
}: {
  body: BuyAgain;
  label?: string;
  a11y?: string;
  compact?: boolean;
}) {
  const ordering = useContext(OrderingContext);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<BuyAgainNote | null>(null);
  if (!ordering) return null;
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    setNote(await runBuyAgain(body, ordering));
    setBusy(false);
  };
  return (
    <BuyAgainView
      label={label}
      a11y={a11y}
      busy={busy}
      note={note}
      onPress={() => void go()}
      onCart={() => ordering.open({ name: 'cart' })}
      compact={compact}
    />
  );
}

const b = StyleSheet.create({
  row: { gap: 8 },
  rowCompact: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingHorizontal: 16,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
  },
  // The button rule (review P1, Ruling 432): Buy again is a main action, yellow; orange is only
  // "Send order request". Pressed a shade darker.
  on: { backgroundColor: t.btnPrimaryPressed, borderColor: t.btnPrimaryPressed },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  small: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    paddingHorizontal: 14,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.btnPrimary,
    backgroundColor: t.btnPrimary,
  },
  smallText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.btnText },
  off: { opacity: 0.6 },
  note: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  noteText: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  bad: { color: t.red700 },
  cart: { minHeight: TARGET, justifyContent: 'center' },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
});
