import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  ProductResponse,
  ProductsResponse,
  SimilarResponse,
  accessoryGroups,
  addedRecGroups,
  addedRecsTitle,
  cardFigure,
  cartExclude,
  productPath,
  productsPath,
  rupees,
  subtotalLabel,
  type Cart,
  type CartLine,
  type ListQuery,
  type ProductCard,
  type RecGroup,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { useAccountQuery } from '../account/useAccountQuery';
import { CardPrice, ClampedName, Photo, PriceFig, CATEGORY_GLYPH } from '../shop/ui';
import { fontFamily, t, TARGET } from '../theme';
import { errorText } from './api';
import { changeCart, useCart } from './cart-store';
import { closeAdded, useAdded, type Added } from './added-store';
import { o } from './ui';
import { SHEET_MAX, isWide, sheetActionMax } from '../ui/layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Reduce Motion (iOS) / Remove animations (Android): the sheet then appears without a slide. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled?.().then((v) => live && setReduced(v));
    return () => {
      live = false;
    };
  }, []);
  return reduced;
}

/** How long the sheet waits for its suggestions before it settles for the toast. */
const WAIT_MS = 2500;
const TOAST_MS = 2000;
/** A downward drag this long closes the sheet. */
const SWIPE_CLOSE = 80;

/** The sheet's props, hook-free (the tests'). */
export interface AddedSheetViewProps {
  line: CartLine | undefined;
  cart: Cart | null;
  title: string;
  groups: readonly RecGroup[];
  /** Suggestions already added from the sheet ("Added"). */
  added: ReadonlySet<string>;
  busy: string | null;
  error: string | null;
  onClose: () => void;
  onCart: () => void;
  onReview: () => void;
  onAdd: (p: ProductCard) => void;
  onProduct?: (id: string) => void;
  onSeeMore?: (g: RecGroup) => void;
  /** Ruling 471: a wide window; Cart and Proceed sit in the sheet's right half, off the fold. */
  wide?: boolean;
}

/** One suggestion: photo, teal name, the GST-inclusive price and a yellow "+ Add". */
function Row({
  p,
  done,
  busy,
  onAdd,
  onProduct,
}: {
  p: ProductCard;
  done: boolean;
  busy: boolean;
  onAdd: () => void;
  onProduct?: (id: string) => void;
}) {
  return (
    <View style={x.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open ${p.name}`}
        disabled={!onProduct}
        onPress={() => onProduct?.(p.id)}
        style={x.rowOpen}
      >
        <Photo
          id={p.photo?.id}
          glyph={p.category ? CATEGORY_GLYPH[p.category] : 'box'}
          style={x.rowArt}
        />
        <View style={x.rowText}>
          <ClampedName style={x.rowName} lines={2}>
            {p.name}
          </ClampedName>
          <CardPrice p={p} size={15} />
        </View>
      </Pressable>
      {cardFigure(p) !== null && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={done ? `${p.name} added` : `Add ${p.name} to cart`}
          accessibilityState={{ busy, disabled: busy || done }}
          disabled={busy || done}
          onPress={onAdd}
          hitSlop={{ top: 4, bottom: 4 }}
          style={[x.add, done && x.addDone]}
        >
          {done && <Icon name="check" size={14} color={t.green700} />}
          <Text style={[x.addText, done && x.addTextDone]}>{done ? 'Added' : '+ Add'}</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The "Added to cart" sheet, hook-free (owner 27-11-2026, Amazon's app): the product with a green
 * ✓ "Added to cart", "Cart subtotal (N items)", an outline Cart and a yellow Proceed, then the
 * suggestions grouped by item group ("Mouse (3)"), at most 2 rows each with "See more".
 */
export function AddedSheetView(p: AddedSheetViewProps) {
  return (
    <View style={x.body}>
      <View style={x.top}>
        {p.line && (
          <Photo
            id={p.line.product.photo?.id}
            glyph={CATEGORY_GLYPH[p.line.product.category]}
            style={x.thumb}
          />
        )}
        <View style={x.okRow} accessibilityRole="header">
          <Icon name="check" size={20} color={t.green700} />
          <Text style={x.ok}>Added to cart</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={p.onClose}
          hitSlop={8}
          style={x.close}
        >
          <Icon name="close" size={22} />
        </Pressable>
      </View>
      {p.cart && (
        <View style={x.subRow}>
          <Text style={x.sub}>Cart {subtotalLabel(p.cart.units).toLowerCase()} </Text>
          <PriceFig fig={rupees(p.cart.totalInclGst)} size={17} />
          <Text style={o.sub}> incl. GST</Text>
        </View>
      )}
      <View style={[x.btns, p.wide && x.btnsAside]}>
        <Pressable
          accessibilityRole="button"
          onPress={p.onCart}
          style={[x.btn, x.btnPlain, p.wide && x.btnSmall]}
        >
          <Text style={x.btnText}>Cart</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !p.cart?.ready }}
          disabled={!p.cart?.ready}
          onPress={p.onReview}
          style={[x.btn, x.btnGold, !p.cart?.ready && o.off]}
        >
          <Text style={x.btnText}>Proceed to order</Text>
        </Pressable>
      </View>
      {p.groups.length > 0 && (
        <Text style={x.recs} accessibilityRole="header">
          {p.title}
        </Text>
      )}
      {p.groups.map((g) => (
        <View key={g.key} style={x.group} accessibilityLabel={g.title}>
          <Text style={x.gh}>
            {g.title} ({g.count})
          </Text>
          {g.items.map((c) => (
            <Row
              key={c.id}
              p={c}
              done={p.added.has(c.id)}
              busy={p.busy === c.id}
              onAdd={() => p.onAdd(c)}
              onProduct={p.onProduct}
            />
          ))}
          {p.onSeeMore && (
            <Pressable
              accessibilityRole="link"
              onPress={() => p.onSeeMore?.(g)}
              hitSlop={8}
              style={x.more}
            >
              <Text style={x.moreText}>See more</Text>
            </Pressable>
          )}
        </View>
      ))}
      {p.error && (
        <Text style={o.error} accessibilityRole="alert">
          {p.error}
        </Text>
      )}
    </View>
  );
}

/** The small dark toast when there is nothing to suggest. */
export function AddedToast() {
  return (
    <View style={x.toastWrap} pointerEvents="none">
      <View style={x.toast} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <Icon name="check" size={20} color="#fff" />
        <Text style={x.toastText}>Added to cart</Text>
      </View>
    </View>
  );
}

const items = <T,>(q: { state: string; data?: { items: T[] } }): T[] =>
  q.state === 'ok' ? (q.data?.items ?? []) : [];

/** The suggestions for the product just added (accessory groups, else together / similar). */
function useRecs(productId: string, cart: Cart | null) {
  const product = useAccountQuery(productPath(productId), ProductResponse);
  const p = product.state === 'ok' ? product.data : undefined;
  const similar = useAccountQuery(`${productPath(productId)}/similar`, SimilarResponse);
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  const facets = all.state === 'ok' ? (all.data?.facets.groups ?? []) : [];
  const groups = accessoryGroups(p?.group, facets);
  const path = (i: number) => {
    const g = groups[i];
    return g ? productsPath({ group: g.slug, sort: 'bestseller' }) : null;
  };
  const g0 = useAccountQuery(path(0), ProductsResponse);
  const g1 = useAccountQuery(path(1), ProductsResponse);
  const g2 = useAccountQuery(path(2), ProductsResponse);
  const g3 = useAccountQuery(path(3), ProductsResponse);
  const lists = [g0, g1, g2, g3];
  const ready = [product, similar, all, ...lists].every((q) => q.state !== 'loading');
  const recGroups = addedRecGroups({
    productId,
    group: p?.group,
    accessories: groups.map((group, i) => ({ group, items: items(lists[i]!) })),
    boughtTogether: p?.boughtTogether,
    similar: items(similar),
    inCart: cartExclude(cart),
  });
  return { ready, groups: recGroups, title: addedRecsTitle(p?.group.name) };
}

function Shown({
  added,
  onCart,
  onReview,
  onProduct,
  onList,
}: {
  added: Added;
  onCart: () => void;
  onReview: () => void;
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
}) {
  const { cart } = useCart(true);
  const recs = useRecs(added.productId, cart);
  const [waited, setWaited] = useState(false);
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const wide = isWide(win.width);
  // Ruling 476: on a wide window the sheet sits wholly in the right half, clear of the open fold
  // (the window's centre), like the system's own sheets; a phone keeps the full-width sheet.
  const aside = wide
    ? {
        alignSelf: 'flex-end' as const,
        maxWidth: Math.min(SHEET_MAX, win.width / 2 - insets.right - 12),
      }
    : null;
  const drag = useRef(new Animated.Value(0)).current;
  const shown = useRef<{ groups: RecGroup[]; title: string } | null>(null);
  useEffect(() => {
    const tm = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(tm);
  }, []);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
        onPanResponderRelease: (_, g) => {
          if (g.dy > SWIPE_CLOSE) closeAdded();
          else Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [drag],
  );
  const decided = recs.ready || waited;
  const isToast = decided && (shown.current ?? recs).groups.length === 0;
  useEffect(() => {
    if (!isToast) return;
    const tm = setTimeout(closeAdded, TOAST_MS);
    return () => clearTimeout(tm);
  }, [isToast]);
  if (!decided) return null;
  // decided once: what "+ Add" puts in the cart stays in the sheet, marked Added
  if (shown.current === null) shown.current = { groups: recs.groups, title: recs.title };
  if (shown.current.groups.length === 0) return <AddedToast />;
  const add = async (p: ProductCard) => {
    if (busy) return;
    setBusy(p.id);
    setError(null);
    try {
      await changeCart({ kind: 'add', productId: p.id, units: 1 });
      setAddedIds((s) => new Set([...s, p.id]));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const go = (fn: () => void) => () => {
    closeAdded();
    fn();
  };
  return (
    <Modal
      transparent
      visible
      animationType={reduced ? 'none' : 'slide'}
      onRequestClose={closeAdded}
      statusBarTranslucent
    >
      <View style={[x.layer, { paddingLeft: insets.left, paddingRight: insets.right }]}>
        <Pressable
          style={x.scrim}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={closeAdded}
        />
        <Animated.View
          style={[x.sheet, aside, { transform: [{ translateY: drag }] }]}
          accessibilityViewIsModal
          {...pan.panHandlers}
        >
          <View style={x.grip} />
          <ScrollView contentContainerStyle={x.scroll}>
            <AddedSheetView
              line={cart?.lines.find((l) => l.product.id === added.productId)}
              cart={cart}
              title={shown.current.title}
              groups={shown.current.groups}
              added={addedIds}
              busy={busy}
              error={error}
              onClose={closeAdded}
              onCart={go(onCart)}
              onReview={go(onReview)}
              onAdd={(p) => void add(p)}
              onProduct={onProduct ? (id) => go(() => onProduct(id))() : undefined}
              onSeeMore={
                onList
                  ? (g) =>
                      go(() =>
                        g.group ? onList({ group: g.group }) : onProduct?.(added.productId),
                      )()
                  : undefined
              }
            />
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/**
 * Amazon's "Added to cart" (owner 27-11-2026), for the signed-in tree: after any Add to cart, a
 * sheet slides up (the page dimmed behind) when there are suggestions, else a small dark toast
 * in the middle for 2 s. Closed by the ✕, a tap outside, a swipe down or Back.
 */
export function AddedSheet(props: {
  onCart: () => void;
  onReview: () => void;
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
}) {
  const added = useAdded();
  if (!added) return null;
  return <Shown key={added.n} added={added} {...props} />;
}

const x = StyleSheet.create({
  layer: { flex: 1, justifyContent: 'flex-end' },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15,17,17,0.45)',
  },
  sheet: {
    maxHeight: '85%',
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: t.surface,
    paddingTop: 8,
  },
  grip: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.line300,
  },
  scroll: { paddingHorizontal: 16, paddingBottom: 28 },
  body: { gap: 10 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8 },
  thumb: { width: 56, height: 56, borderRadius: 6 },
  okRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  ok: { fontFamily: fontFamily.bold, fontSize: 18, color: t.green700 },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  subRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  sub: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  btns: { flexDirection: 'row', gap: 10 },
  /** Ruling 471: wide, the two buttons stay in the sheet's right half (the open fold is its centre). */
  btnsAside: { width: '100%', maxWidth: sheetActionMax(SHEET_MAX, 16), alignSelf: 'flex-end' },
  btnSmall: { flex: 0, minWidth: 84 },
  btn: {
    flex: 1,
    minHeight: TARGET,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  btnPlain: { borderWidth: 1, borderColor: t.line300, backgroundColor: t.surface },
  btnGold: { backgroundColor: t.btnPrimary },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  recs: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    fontFamily: fontFamily.bold,
    fontSize: 17,
    color: t.ink900,
  },
  group: { gap: 4 },
  gh: {
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 4,
    backgroundColor: t.floor,
    fontFamily: fontFamily.bold,
    fontSize: 13,
    color: t.ink600,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  rowOpen: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TARGET },
  rowArt: { width: 64, height: 64, borderRadius: 6 },
  rowText: { flex: 1, gap: 2 },
  rowName: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.link },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
  },
  addDone: { backgroundColor: t.floor },
  addText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  addTextDone: { color: t.green700 },
  more: { minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  moreText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.link },
  toastWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(15,17,17,0.92)',
  },
  toastText: { fontFamily: fontFamily.bold, fontSize: 15, color: '#fff' },
});
