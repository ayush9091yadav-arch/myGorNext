import { useContext, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import {
  BOUGHT_TOGETHER_MIN,
  boughtTogetherSelection,
  rupees,
  type Product,
  type ProductCard,
  type Role,
} from '@mygronext/shared';
import { Sheet } from '../account/ui';
import { Icon } from '../account/icons';
import { OrderingContext, keptOnPhone } from './context';
import { Btn } from './ui';
import { fontFamily, t } from '../theme';
import { mayPrice } from '../shop/model';
import { CardPrice, Photo } from '../shop/ui';
import { pressedFx } from '../ui/ds';

/**
 * "Frequently bought together" (owner 23-11-2026), as the web's: this product and the 2 or 3
 * products dealers usually buy with it, photos with "+" between, a tick for each product with a
 * figure, the total and one button that adds one unit of each ticked product. Only while ordering
 * is on and for a price role; Accounts and Viewer see the products and names only. Nothing with
 * fewer than 2 suggestions (or from an older API).
 */

/** The figure a price role sees on a card, or null. */
const figure = (c: ProductCard): string | null =>
  c.priceWithheld === undefined ? (c.price?.amountInclGst ?? null) : null;

/** The section's products, in order, with the figure each may be added at (null: never added). */
export function boughtTogetherEntries(p: Product, buy: boolean) {
  const all: ProductCard[] = [p, ...(p.boughtTogether ?? [])];
  return all.map((c) => ({ card: c, id: c.id, amount: buy ? figure(c) : null }));
}

/** Adds one unit of each, in order; the count added and the words of what went wrong, if any. */
export async function addEach(
  ids: readonly string[],
  add: (id: string, units: number) => Promise<string | null>,
): Promise<{ added: number; problem: string | null }> {
  let added = 0;
  for (const id of ids) {
    const problem = await add(id, 1);
    // Kept on the phone (offline) counts as added: it goes to the cart once online.
    if (problem !== null && !keptOnPhone(problem)) return { added, problem };
    added++;
  }
  return { added, problem: null };
}

/** Hook-free: the section as it is now. */
export function BoughtTogetherView({
  p,
  buy,
  ticked,
  onToggle,
  onAdd,
  onOpen,
  busy = false,
  note = null,
}: {
  p: Product;
  /** A price role while ordering is on: ticks, total and the button. */
  buy: boolean;
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onAdd: () => void;
  onOpen: (id: string) => void;
  busy?: boolean;
  note?: { ok: boolean; text: string } | null;
}) {
  if ((p.boughtTogether ?? []).length < BOUGHT_TOGETHER_MIN) return null;
  const entries = boughtTogetherEntries(p, buy);
  const sel = boughtTogetherSelection(entries, ticked);
  return (
    <Sheet label="Frequently bought together">
      <Text style={f_.title} accessibilityRole="header">
        Frequently bought together
      </Text>
      <View style={f_.pics} importantForAccessibility="no-hide-descendants">
        {entries.map((e, i) => (
          <View key={e.id} style={f_.picRow}>
            {i > 0 && <Text style={f_.plus}>+</Text>}
            <View style={[f_.pic, buy && !ticked.has(e.id) && f_.off]}>
              <Photo id={e.card.photo?.id} style={f_.picBox} />
            </View>
          </View>
        ))}
      </View>
      {entries.map((e, i) => {
        const tick = buy && e.amount !== null;
        const on = ticked.has(e.id);
        const text = (
          <View style={f_.rowText}>
            <Text style={f_.name}>
              {i === 0 && <Text style={f_.this}>This item: </Text>}
              {e.card.name}
            </Text>
            <CardPrice p={e.card} />
          </View>
        );
        return (
          <View key={e.id} style={f_.row}>
            {tick ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={e.card.name}
                accessibilityState={{ checked: on }}
                onPress={() => onToggle(e.id)}
                hitSlop={6}
                style={({ pressed }) => [f_.box, on && f_.boxOn, pressed && pressedFx]}
              >
                {on && <Icon name="check" size={16} color={t.ink900} />}
              </Pressable>
            ) : null}
            {i === 0 ? (
              text
            ) : (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Open ${e.card.name}`}
                onPress={() => onOpen(e.id)}
                style={({ pressed }) => [f_.grow, pressed && pressedFx]}
              >
                {text}
              </Pressable>
            )}
          </View>
        );
      })}
      {buy && (
        <View style={f_.buy}>
          {sel.total !== null && (
            <Text style={f_.total}>
              Total price: <Text style={f_.totalFig}>{rupees(sel.total)}</Text>
              <Text style={f_.gst}> incl. GST</Text>
            </Text>
          )}
          <Btn
            label={busy ? 'Adding…' : sel.label}
            tone="gold"
            busy={busy}
            disabled={sel.ids.length === 0}
            onPress={onAdd}
          />
          {note && (
            <Text style={[f_.note, !note.ok && f_.bad]} accessibilityLiveRegion="polite">
              {note.text}
            </Text>
          )}
        </View>
      )}
    </Sheet>
  );
}

/** The stateful section on the product screen. */
export function BoughtTogether({
  p,
  role,
  onOpen,
}: {
  p: Product;
  role: Role;
  onOpen: (id: string) => void;
}) {
  const ordering = useContext(OrderingContext);
  const buy = ordering !== null && mayPrice(role);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        boughtTogetherEntries(p, buy)
          .filter((e) => e.amount !== null)
          .map((e) => e.id),
      ),
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const onToggle = (id: string) => {
    setNote(null);
    setTicked((x) => {
      const n = new Set(x);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  const onAdd = async () => {
    if (busy || ordering === null) return;
    const { ids } = boughtTogetherSelection(boughtTogetherEntries(p, buy), ticked);
    if (ids.length === 0) return;
    setBusy(true);
    setNote(null);
    const { added, problem } = await addEach(ids, (id, units) => ordering.add(id, units));
    setBusy(false);
    setNote(
      problem === null
        ? { ok: true, text: `${added} added to your cart` }
        : { ok: false, text: added > 0 ? `${added} added. ${problem}` : problem },
    );
  };
  return (
    <BoughtTogetherView
      p={p}
      buy={buy}
      ticked={ticked}
      onToggle={onToggle}
      onAdd={() => void onAdd()}
      onOpen={onOpen}
      busy={busy}
      note={note}
    />
  );
}

const f_ = StyleSheet.create({
  title: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900, marginBottom: 10 },
  pics: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 },
  picRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 4 },
  pic: { width: 76, height: 76 },
  picBox: { width: 76, height: 76 },
  off: { opacity: 0.35 },
  plus: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink600, marginHorizontal: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: t.ink500,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  boxOn: { backgroundColor: t.gold400, borderColor: t.ink900 },
  grow: { flex: 1 },
  rowText: { flex: 1, gap: 2 },
  name: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink900 },
  this: { fontFamily: fontFamily.bold },
  buy: { marginTop: 12, gap: 8 },
  total: { fontFamily: fontFamily.regular, fontSize: 16, color: t.ink900 },
  totalFig: { fontFamily: fontFamily.bold },
  gst: { fontSize: 13, color: t.ink600 },
  note: { fontFamily: fontFamily.regular, fontSize: 14, color: t.green700 },
  bad: { color: t.red700 },
});
