import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Snack } from '../ui/Snack';
import { Pressable } from '../ui/Press';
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
import { CardPrice, ClampedName, Photo, PriceFig, WholePrice, CATEGORY_GLYPH } from '../shop/ui';
import { fontFamily, t, TARGET } from '../theme';
import { errorText } from './api';
import { changeCart, useCart } from './cart-store';
import { closeAdded, useAdded, type Added } from './added-store';
import { o } from './ui';
import { SHEET_MAX, isWide, sheetActionMax } from '../ui/layout';
import { SheetModal, SheetOutside, SheetPanel, SheetPresence, SheetScrim } from '../ui/Sheet';
import { SwapIn } from '../ui/Fill';

/** Ruling 497: the wide Added-to-cart panel's width (Amazon's side panel is about this). */
const SIDE_PANEL_MAX = 400;
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pressedFx } from '../ui/ds';

/** How long the sheet waits for its suggestions before it settles for the toast. */
const WAIT_MS = 2500;
/** The toast's time on screen, counted from when it first showed. */
const TOAST_MS = 2000;
/** ... and at least this long once there is nothing to suggest (it never just blinks). */
const TOAST_MIN_MS = 600;
/** Suggestions quicker than this open the sheet with no toast first (review S6: no flash). */
const TOAST_GRACE_MS = 300;
/** The toast's distance from the bottom: above the tab bar and the sticky Add to cart bar. */
const TOAST_BOTTOM = 136;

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
  /** Ruling 500: the head row keeps clear of the Duo's clock (pt); the rest spans the panel. */
  headRight?: number;
  /**
   * Android review 11-12-2026: the sheet draws its head (product, subtotal, Cart and Proceed)
   * above its scroller and the suggestions inside it, so a drag on the head always moves the
   * sheet (a scroller under the finger took the drag on Android). Default: both.
   */
  part?: 'head' | 'body';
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
        style={({ pressed }) => [x.rowOpen, pressed && pressedFx]}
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
          style={({ pressed }) => [x.add, done && x.addDone, pressed && pressedFx]}
        >
          <SwapIn swap={done ? 'done' : 'add'}>
            <View style={x.addInner}>
              {done && <Icon name="check" size={14} color={t.green700} />}
              <Text style={[x.addText, done && x.addTextDone]}>{done ? 'Added' : '+ Add'}</Text>
            </View>
          </SwapIn>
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
  const head = p.part !== 'body';
  const body = p.part !== 'head';
  return (
    <View style={[x.body, p.part === 'head' && x.bodyHead, p.part === 'body' && x.bodyRest]}>
      {head && (
        <>
          <View style={[x.top, p.headRight ? { marginRight: p.headRight } : null]}>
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
              style={({ pressed }) => [x.close, pressed && pressedFx]}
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
              style={({ pressed }) => [
                x.btn,
                x.btnPlain,
                p.wide && x.btnSmall,
                pressed && pressedFx,
              ]}
            >
              <Text style={x.btnText}>Cart</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !p.cart?.ready }}
              disabled={!p.cart?.ready}
              onPress={p.onReview}
              style={({ pressed }) => [
                x.btn,
                x.btnGold,
                !p.cart?.ready && o.off,
                pressed && pressedFx,
              ]}
            >
              <Text style={x.btnText}>Proceed to order</Text>
            </Pressable>
          </View>
        </>
      )}
      {body && p.groups.length > 0 && (
        <Text style={x.recs} accessibilityRole="header">
          {p.title}
        </Text>
      )}
      {body &&
        p.groups.map((g) => (
          <View key={g.key} style={x.group} accessibilityLabel={g.title}>
            {/* Ruling 480: a plain subheading (no grey bar, no count), like the shop's own sections */}
            <Text style={x.gh}>{g.title}</Text>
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
                style={({ pressed }) => [x.more, pressed && pressedFx]}
              >
                <Text style={x.moreText}>See more</Text>
              </Pressable>
            )}
          </View>
        ))}
      {body && p.error && (
        <Text style={o.error} accessibilityRole="alert">
          {p.error}
        </Text>
      )}
    </View>
  );
}

/**
 * "Added to cart" (nothing to suggest, or while the suggestions load). Native feel (owner
 * 11-12-2026): Android's snackbar above the product page's sticky bar (review S6) with "View
 * cart"; iOS's banner from the top with the same one action. It leaves with its own exit.
 */
export function AddedToast({
  show = true,
  bottom,
  top = 8,
  onCart,
}: {
  show?: boolean;
  bottom?: number;
  top?: number;
  onCart?: () => void;
}) {
  return (
    <Snack
      show={show}
      text="Added to cart"
      action={onCart ? { label: 'View cart', onPress: onCart } : undefined}
      top={top}
      bottom={bottom ?? 0}
    />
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
  const [grace, setGrace] = useState(false);
  // the fixed head's height: the sheet drags from anywhere on it
  const [headH, setHeadH] = useState(64);
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const wide = isWide(win.width);
  // Ruling 497 (owner 02-12-2026, "a sidebar like on the laptop"): on a wide window (open Duo,
  // Fold, iPad) Added to cart is a full-height panel that slides in from the right, as on
  // Amazon's site, wholly in the right half (clear of the open fold); its white runs to the
  // screen edge, its content keeps the safe area. A phone keeps the bottom sheet.
  const panelW = Math.min(SIDE_PANEL_MAX, win.width / 2 - 12);
  const aside = wide
    ? [
        x.side,
        {
          width: panelW + insets.right,
          // Ruling 500: its rows run to the screen edge; only the head row clears the clock
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom,
        },
      ]
    : null;
  const shown = useRef<{ groups: RecGroup[]; title: string } | null>(null);
  const toastAt = useRef<number | null>(null);
  useEffect(() => {
    const tm = setTimeout(() => setWaited(true), WAIT_MS);
    // Ruling 553 (review S6): quick suggestions go straight to the sheet, with no toast flash
    const tg = setTimeout(() => setGrace(true), TOAST_GRACE_MS);
    return () => {
      clearTimeout(tm);
      clearTimeout(tg);
    };
  }, []);
  const decided = recs.ready || waited;
  if (decided && shown.current === null)
    // decided once: what "+ Add" puts in the cart stays in the sheet, marked Added
    shown.current = { groups: recs.groups, title: recs.title };
  const sheet = shown.current !== null && shown.current.groups.length > 0;
  const isToast = decided && !sheet;
  // Ruling 553 (Emil Kowalski: feedback at once, never a silent wait): while the suggestions are
  // read the "Added to cart" toast shows (after a short grace); the sheet takes its place if
  // there are any, and the toast leaves under the dim
  const toastOn = !sheet && (decided || grace);
  useEffect(() => {
    if (!toastOn || toastAt.current !== null) return;
    toastAt.current = Date.now();
    // one announcement for a screen reader (the toast itself is not a live region)
    try {
      AccessibilityInfo.announceForAccessibility?.('Added to cart');
    } catch {
      // no screen reader API (a test)
    }
  }, [toastOn]);
  useEffect(() => {
    if (!isToast) return;
    // 2 s from when the toast first showed (the wait counts), so it never stays over 2.5 s
    const since = toastAt.current === null ? 0 : Date.now() - toastAt.current;
    const tm = setTimeout(closeAdded, Math.max(TOAST_MIN_MS, TOAST_MS - since));
    return () => clearTimeout(tm);
  }, [isToast]);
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
  const view: AddedSheetViewProps = {
    headRight: wide ? insets.right : 0,
    line: cart?.lines.find((l) => l.product.id === added.productId),
    cart,
    title: shown.current?.title ?? '',
    groups: shown.current?.groups ?? [],
    added: addedIds,
    busy,
    error,
    onClose: closeAdded,
    onCart: go(onCart),
    onReview: go(onReview),
    onAdd: (p) => void add(p),
    onProduct: onProduct ? (id) => go(() => onProduct(id))() : undefined,
    onSeeMore: onList
      ? (g) => go(() => (g.group ? onList({ group: g.group }) : onProduct?.(added.productId)))()
      : undefined,
  };
  return (
    <>
      <AddedToast
        show={toastOn}
        bottom={TOAST_BOTTOM + insets.bottom}
        top={insets.top + 8}
        onCart={go(onCart)}
      />
      {sheet && shown.current && (
        // Ruling 553 (review B1): the shared sheet, so it rises when it first shows and every
        // close (✕, a tap outside, a swipe, Back, Cart, Proceed) plays its exit
        <SheetModal onRequestClose={closeAdded} statusBarTranslucent>
          <SheetScrim
            style={[
              x.layer,
              x.layerDim,
              !wide && { paddingLeft: insets.left, paddingRight: insets.right },
            ]}
          >
            <SheetOutside style={x.fill} onClose={closeAdded} />
            <SheetPanel
              style={[x.sheet, aside]}
              edge={wide ? 'right' : 'bottom'}
              handle={false}
              onClose={closeAdded}
              dragArea={headH}
              accessibilityViewIsModal
            >
              <WholePrice.Provider value>
                <View
                  onLayout={(e) =>
                    setHeadH(Math.max(64, Math.round(e.nativeEvent.layout.height + 8)))
                  }
                >
                  {!wide && <View style={x.grip} />}
                  <AddedSheetView part="head" {...view} />
                </View>
                <ScrollView contentContainerStyle={x.scroll}>
                  <AddedSheetView part="body" {...view} />
                </ScrollView>
              </WholePrice.Provider>
            </SheetPanel>
          </SheetScrim>
        </SheetModal>
      )}
    </>
  );
}

/**
 * Amazon's "Added to cart" (owner 27-11-2026), for the signed-in tree: after any Add to cart, a
 * sheet slides up (the page dimmed behind) when there are suggestions, else a small dark toast
 * for 2 s. Closed by the ✕, a tap outside, a swipe down or Back; each plays the sheet's exit.
 */
export function AddedSheet(props: {
  onCart: () => void;
  onReview: () => void;
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
}) {
  const added = useAdded();
  return (
    <SheetPresence show={added !== null}>
      {added && <Shown key={added.n} added={added} {...props} />}
    </SheetPresence>
  );
}

const x = StyleSheet.create({
  layer: { flex: 1, justifyContent: 'flex-end' },
  fill: { flex: 1 },
  layerDim: { backgroundColor: 'rgba(15,17,17,0.45)' },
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
  /** Ruling 497: the wide panel, full height at the right edge. */
  side: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    maxHeight: '100%',
    maxWidth: undefined,
    borderTopRightRadius: 0,
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: -4, height: 0 },
    elevation: 12,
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
  bodyHead: { paddingHorizontal: 16, paddingBottom: 10 },
  bodyRest: { paddingTop: 2 },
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
    fontSize: 18,
    color: t.ink900,
  },
  group: { gap: 4 },
  gh: {
    marginTop: 6,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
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
  addInner: { flexDirection: 'row', alignItems: 'center', gap: 4 },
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
    // Ruling 553 (Sonner): a toast sits at the bottom, just above the tab bar, where the store's
    // switch toast is, not in the middle of the page
    justifyContent: 'flex-end',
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
