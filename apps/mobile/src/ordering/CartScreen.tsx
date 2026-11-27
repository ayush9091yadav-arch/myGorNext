import { useState, type ReactElement, type ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  View,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  PLACE_ORDER_OFFLINE,
  addOnLabel,
  rupees,
  type Cart,
  type CartLine,
} from '@mygronext/shared';
import { BackRow, ClampedName, Photo, PriceFig, CATEGORY_GLYPH } from '../shop/ui';
import { fontFamily, lift, t, TARGET } from '../theme';
import { useOfflineStatus } from '../offline/useOffline';
import { OFFLINE_TEXT } from '../wishlist/WishlistScreen';
import { errorText, orderingApi } from './api';
import { changeCart, keepCart, useCart } from './cart-store';
import { warning } from '../haptics';
import type { CartOp } from './offline-cart';
import { unitsText } from './model';
import { Block, Btn, Stepper, o } from './ui';
import { GstRows, useGstSplit, type GstSplit } from './gst';
import { EmptyState } from '../ui/EmptyState';

/** Why a line cannot go as it is (Rulings 110, 244); never a stock word. */
const PROBLEM: Readonly<Record<NonNullable<CartLine['problem']>, string>> = {
  not_listed: 'No longer offered by GroNext. Remove it to go on.',
  price_on_request: 'Price on request. Call your GroNext team for this product.',
  price_held: 'Prices are being updated. Try again in a while.',
};

/**
 * Owner 25-11 (Amazon): a line's photo, and its brand and name, open the product page. Without
 * `onOpen` (a role without Shop, or a product no longer offered) it is plain, never an error.
 */
function OpenProduct({
  name,
  onOpen,
  style,
  children,
}: {
  name: string;
  onOpen: (() => void) | undefined;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  if (!onOpen) return <View style={style}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${name}`}
      onPress={onOpen}
      style={[style, c.openTarget]}
    >
      {children}
    </Pressable>
  );
}

/** One cart line, hook-free. */
export function CartLineView({
  l,
  busy,
  onUnits,
  onRemove,
  onSave,
  onOpen,
}: {
  l: CartLine;
  busy: boolean;
  onUnits: (n: number) => void;
  onRemove: () => void;
  /** Ruling 400: out of the cart into Saved for later (not for a line no longer offered). */
  onSave?: () => void;
  /** Owner 25-11: open the product page (the photo and the name). */
  onOpen?: () => void;
}) {
  const open = l.problem === 'not_listed' ? undefined : onOpen;
  return (
    <View style={c.line} accessibilityLabel={l.product.name}>
      <OpenProduct name={l.product.name} onOpen={open} style={c.thumb}>
        <Photo
          id={l.product.photo?.id}
          glyph={CATEGORY_GLYPH[l.product.category]}
          label={l.product.name}
        />
      </OpenProduct>
      <View style={c.main}>
        <OpenProduct name={l.product.name} onOpen={open} style={c.nameBox}>
          <Text style={c.brand}>{l.product.brand}</Text>
          {/* Ruling 424: the name in two lines at a word, then the line total, then each */}
          <ClampedName style={c.name} lines={2}>
            {l.product.name}
          </ClampedName>
        </OpenProduct>
        {l.lineTotalInclGst && <PriceFig fig={rupees(l.lineTotalInclGst)} size={18} />}
        {l.bundle && (
          <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
        )}
        {l.unitPriceInclGst && (
          <Text style={c.each}>{rupees(l.unitPriceInclGst)} each incl. GST</Text>
        )}
        {l.priceWas && l.unitPriceInclGst && (
          <Text style={c.was}>The price changed from {rupees(l.priceWas)} since you added it.</Text>
        )}
        {l.problem && <Text style={o.error}>{PROBLEM[l.problem]}</Text>}
        <View style={c.controls}>
          <Stepper
            units={l.units}
            onUnits={onUnits}
            disabled={busy || l.problem === 'not_listed'}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${l.product.name}`}
            disabled={busy}
            onPress={onRemove}
            style={c.pill}
          >
            <Text style={c.pillText}>Remove</Text>
          </Pressable>
          {onSave && l.problem !== 'not_listed' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Save ${l.product.name} for later`}
              disabled={busy}
              onPress={onSave}
              style={c.pill}
            >
              <Text style={c.pillText}>Save for later</Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

/** A saved line's note (never a stock word). */
const SAVED_PROBLEM: Readonly<Record<NonNullable<CartLine['problem']>, string>> = {
  not_listed: 'No longer offered by GroNext.',
  price_on_request: 'Price on request. Call your GroNext team for this product.',
  price_held: 'Prices are being updated. Try again in a while.',
};

/** Ruling 400: one Saved for later line, hook-free: its units, Move to cart and Delete. */
export function SavedLineView({
  l,
  busy,
  onMove,
  onDelete,
  onOpen,
}: {
  l: CartLine;
  busy: boolean;
  onMove: () => void;
  onDelete: () => void;
  /** Owner 25-11: open the product page (the photo and the name). */
  onOpen?: () => void;
}) {
  const movable = l.problem !== 'not_listed' && l.problem !== 'price_on_request';
  const open = l.problem === 'not_listed' ? undefined : onOpen;
  return (
    <View style={c.line} accessibilityLabel={l.product.name}>
      <OpenProduct
        name={l.product.name}
        onOpen={open}
        style={[c.thumb, l.problem === 'not_listed' && c.gone]}
      >
        <Photo
          id={l.product.photo?.id}
          glyph={CATEGORY_GLYPH[l.product.category]}
          label={l.product.name}
        />
      </OpenProduct>
      <View style={c.main}>
        <OpenProduct name={l.product.name} onOpen={open} style={c.nameBox}>
          {l.product.brand !== '' && <Text style={c.brand}>{l.product.brand}</Text>}
          <ClampedName style={c.name} lines={3}>
            {l.product.name}
          </ClampedName>
        </OpenProduct>
        {l.bundle && (
          <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
        )}
        {l.unitPriceInclGst && (
          <Text style={c.price}>
            {rupees(l.unitPriceInclGst)} <Text style={o.sub}>each, incl. GST</Text>
          </Text>
        )}
        <Text style={o.sub}>{unitsText(l.units)}</Text>
        {l.problem && <Text style={o.error}>{SAVED_PROBLEM[l.problem]}</Text>}
        <View style={c.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Move ${l.product.name} to cart`}
            accessibilityState={{ disabled: busy || !movable }}
            disabled={busy || !movable}
            onPress={onMove}
            style={[c.move, (busy || !movable) && o.off]}
          >
            <Text style={c.moveText}>Move to cart</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Delete ${l.product.name}`}
            disabled={busy}
            onPress={onDelete}
            hitSlop={8}
          >
            <Text style={o.link}>Delete</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** The cart's props (the screen's and the tests'). */
export interface CartViewProps {
  /** Ruling 429: the empty cart's "Go to Shop" (absent: no button). */
  onShop?: () => void;
  cart: Cart;
  busy: boolean;
  error: string;
  onUnits: (lineId: string, n: number) => void;
  onRemove: (lineId: string) => void;
  onReview: () => void;
  onOrders: () => void;
  /** Ruling 400: Save for later, Move to cart, Delete (absent: not offered). */
  onSave?: (lineId: string) => void;
  onMove?: (savedId: string) => void;
  onDeleteSaved?: (savedId: string) => void;
  /** Ruling 396: no connection: the cart may be changed, but no order can be placed. */
  offline?: boolean;
  /** Changes made offline, not yet sent; the review waits for them. */
  pending?: number;
  /** Units added offline of products not in the cart yet. */
  waitingAdds?: number;
  /** Review P1 point 39: the total's taxable value and GST (null: a line's rate is unknown). */
  gst?: GstSplit | null;
  /** Owner 25-11: a line's photo and name open the product page (absent: not links). */
  onProduct?: (productId: string) => void;
}

/**
 * The cart, hook-free, as a list of blocks (the screen pins the subtotal while the lines scroll,
 * Ruling 429): the head, the subtotal and "Proceed to order", the lines, Saved for later.
 * `sticky` is the subtotal's place in the list (null when the cart is empty).
 */
export function cartBlocks({
  cart,
  busy,
  error,
  onUnits,
  onRemove,
  onReview,
  onOrders,
  onSave,
  onMove,
  onDeleteSaved,
  offline = false,
  pending = 0,
  waitingAdds = 0,
  onShop,
  gst = null,
  onProduct,
}: CartViewProps): { blocks: ReactElement[]; sticky: number | null } {
  const empty = cart.lines.length === 0 && waitingAdds === 0;
  const blocked = offline || pending > 0;
  const blocks: ReactElement[] = [
    <View key="head" style={o.head}>
      <Text style={o.title} accessibilityRole="header">
        Cart
      </Text>
      {!empty && (
        <Text style={o.sub}>
          {unitsText(cart.units)} · {cart.lines.length}{' '}
          {cart.lines.length === 1 ? 'product' : 'products'}
        </Text>
      )}
    </View>,
  ];
  let sticky: number | null = null;
  if (empty)
    blocks.push(
      <Block key="empty">
        <EmptyState kind="cart" onGo={onShop} />
      </Block>,
    );
  else {
    sticky = blocks.length;
    blocks.push(
      // Ruling 429: the subtotal as a floating card, pinned while the lines scroll
      <View key="subtotal" style={c.sumWrap}>
        <View style={c.sumCard} accessibilityLabel="Cart total">
          {/* Ruling 424: Amazon's "(N items): ₹X" over a full-width Proceed; review P1 point 45:
              the cart's one total, named "Total (N units)" */}
          <View
            style={c.subtotalRow}
            accessible
            accessibilityLabel={`Total (${unitsText(cart.units)}): ${rupees(cart.totalInclGst)} incl. GST`}
          >
            <Text style={c.subtotal}>Total ({unitsText(cart.units)}): </Text>
            <PriceFig fig={rupees(cart.totalInclGst)} size={22} />
            <Text style={o.sub}> incl. GST</Text>
          </View>
          {/* review P1 point 39: the taxable value and GST, when every line's rate is known */}
          {gst && <GstRows split={gst} />}
          <View style={c.cta}>
            <Btn
              label="Proceed to order"
              tone="gold"
              onPress={onReview}
              disabled={!cart.ready || busy || blocked}
            />
          </View>
          {offline && <Text style={o.error}>{PLACE_ORDER_OFFLINE}</Text>}
          {!offline && pending > 0 && <Text style={o.sub}>Saving your cart changes…</Text>}
          {waitingAdds > 0 && (
            <Text style={o.sub}>
              {unitsText(waitingAdds)} added on this phone will show here once you’re online.
            </Text>
          )}
          {!cart.ready && (
            <Text style={o.error}>
              Some lines cannot be sent. Remove them or call your GroNext team.
            </Text>
          )}
        </View>
      </View>,
      <Block key="lines" label="Products in your cart">
        {cart.lines.map((l) => (
          <CartLineView
            key={l.id}
            l={l}
            busy={busy}
            onUnits={(n) => onUnits(l.id, n)}
            onRemove={() => onRemove(l.id)}
            onSave={onSave ? () => onSave(l.id) : undefined}
            onOpen={onProduct ? () => onProduct(l.product.id) : undefined}
          />
        ))}
      </Block>,
    );
  }
  if (cart.saved.length > 0)
    blocks.push(
      <Block key="saved" label="Saved for later">
        <Text style={o.h2} accessibilityRole="header">
          Saved for later ({cart.saved.length} {cart.saved.length === 1 ? 'product' : 'products'})
        </Text>
        {cart.saved.map((l) => (
          <SavedLineView
            key={l.id}
            l={l}
            busy={busy}
            onMove={() => onMove?.(l.id)}
            onDelete={() => onDeleteSaved?.(l.id)}
            onOpen={onProduct ? () => onProduct(l.product.id) : undefined}
          />
        ))}
      </Block>,
    );
  if (error !== '')
    blocks.push(
      <Block key="error">
        <Text style={o.error} accessibilityRole="alert">
          {error}
        </Text>
      </Block>,
    );
  blocks.push(
    <Block key="orders">
      <Pressable accessibilityRole="link" onPress={onOrders} style={c.ordersLink}>
        <Text style={o.link}>Your orders</Text>
      </Pressable>
    </Block>,
  );
  return { blocks, sticky };
}

/** The cart, hook-free: lines, the subtotal and "Proceed to order". */
export function CartView(props: CartViewProps) {
  return <>{cartBlocks(props).blocks}</>;
}

export function CartScreen({
  backLabel,
  onBack,
  onReview,
  onOrders,
  onShop,
  onProduct,
}: {
  /** Absent when the screen is a tab (the Cart tab, Ruling 348): no back row. */
  backLabel?: string;
  onBack?: () => void;
  onReview: () => void;
  onOrders: () => void;
  onShop?: () => void;
  /** Owner 25-11: open a line's product page (absent: a role without Shop). */
  onProduct?: (productId: string) => void;
}) {
  const { q, cart, waitingAdds, pending } = useCart(true);
  const gst = useGstSplit(cart?.lines ?? [], cart?.totalInclGst ?? '0.00');
  const { offline } = useOfflineStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Ruling 400: Saved for later needs a connection and no cart changes waiting on the phone.
  const saved = async (fn: () => Promise<Cart>) => {
    if (busy) return;
    if (offline || pending > 0) {
      setError(OFFLINE_TEXT);
      return;
    }
    setBusy(true);
    setError('');
    try {
      keepCart(await fn());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const state: 'loading' | 'ok' | 'error' =
    cart !== null ? 'ok' : q.state === 'loading' ? 'loading' : 'error';
  // Ruling 396: online, a change goes to the server; offline it waits on this phone.
  const change = async (op: CartOp) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await changeCart(op);
    } catch (err) {
      warning();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const before: ReactElement[] = [];
  if (backLabel !== undefined && onBack)
    before.push(<BackRow key="back" label={backLabel} onPress={onBack} />);
  if (state === 'loading')
    before.push(
      <Text key="loading" style={c.notice}>
        Loading your cart…
      </Text>,
    );
  if (state === 'error')
    before.push(
      <View key="error" style={c.noticeBox}>
        <Text style={o.error}>Your cart could not be loaded.</Text>
        <Pressable accessibilityRole="button" onPress={q.retry}>
          <Text style={o.link}>Try again</Text>
        </Pressable>
      </View>,
    );
  const view =
    state === 'ok' && cart
      ? cartBlocks({
          cart,
          busy,
          error,
          onUnits: (id, units) => void change({ kind: 'set', lineId: id, units }),
          onRemove: (id) => void change({ kind: 'remove', lineId: id }),
          onSave: (id) => void saved(() => orderingApi.saveForLater(id)),
          onMove: (id) => void saved(() => orderingApi.moveToCart(id)),
          onDeleteSaved: (id) => void saved(() => orderingApi.deleteSaved(id)),
          offline,
          pending,
          waitingAdds,
          onReview,
          onOrders,
          onShop,
          gst,
          onProduct,
        })
      : { blocks: [], sticky: null };
  // Ruling 429: the subtotal card stays pinned at the top while the lines scroll
  return (
    <ScrollView
      style={o.scroll}
      contentContainerStyle={o.gap}
      stickyHeaderIndices={view.sticky === null ? undefined : [before.length + view.sticky]}
    >
      {[...before, ...view.blocks]}
    </ScrollView>
  );
}

const c = StyleSheet.create({
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  thumb: { width: 64, height: 64, borderRadius: 8, overflow: 'hidden' },
  main: { flex: 1, gap: 3 },
  // Owner 25-11: the brand and name (a link to the product when it can open)
  nameBox: { gap: 3 },
  openTarget: { minHeight: TARGET },
  brand: {
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  name: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink900 },
  each: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  subtotalRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  subtotal: { fontFamily: fontFamily.regular, fontSize: 16, color: t.ink900 },
  // Ruling 429: Remove and Save for later as quiet links (link colour, 13 px)
  pill: { minHeight: 44, paddingHorizontal: 6, justifyContent: 'center' },
  pillText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.link },
  // Ruling 429: the subtotal as a floating white card
  sumWrap: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: t.floor },
  sumCard: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    borderRadius: 8,
    backgroundColor: t.cardBg,
    ...lift,
  },
  price: {
    marginTop: 2,
    fontFamily: fontFamily.bold,
    fontSize: 17,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  was: { fontFamily: fontFamily.regular, fontSize: 13, color: t.amber800 },
  // review P0 point 10: 24 px between Remove and Save for later
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    rowGap: 8,
    columnGap: 24,
    marginTop: 8,
  },
  gone: { opacity: 0.55 },
  move: {
    minHeight: TARGET, // review P0 point 10 (was 36)
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  cta: { marginTop: 12 },
  ordersLink: { minHeight: 44, justifyContent: 'center' },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  noticeBox: { gap: 8, padding: 16, backgroundColor: t.surface },
});
