import { PressScale } from '../ui/PressScale';
import { useState, type ReactElement, type ReactNode } from 'react';
import { CartSchemeBanner } from '../schemes/Hints';
import { Pressable, Text, View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EdgeScroll, Band } from '../ui/Bleed';
import { gridCellPct, MEDIUM_FROM } from '../ui/layout';
import { PaneWidthContext, usePaneGrid } from '../ui/PaneWidth';
import { cartSplit, cartWidths, paneTotal } from '../ui/panes';
import {
  EdgeInsetContext,
  usePageScrolled,
  useRightInset,
  useContentWidth,
  useStatusCorner,
  useWindow,
} from '../ui/useLayout';
import {
  PLACE_ORDER_OFFLINE,
  ProductResponse,
  addOnLabel,
  itemsText,
  modelText,
  productPath,
  rupees,
  subtotalLabel,
  type Cart,
  type CartLine,
  type ListQuery,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import { Icon } from '../account/icons';
import { shareProduct } from '../shop/ProductScreen';
import { CartExtras } from './CartExtras';
import { BackRow, ClampedName, Photo, PriceFig, CATEGORY_GLYPH } from '../shop/ui';
import { fontFamily, lift, t, TARGET } from '../theme';
import { queryCache } from '../offline/cache';
import { useOfflineStatus } from '../offline/useOffline';
import { OFFLINE_TEXT } from '../wishlist/WishlistScreen';
import { errorText, orderingApi } from './api';
import { changeCart, clearRefused, keepCart, undoRemove, useCart, useRefused } from './cart-store';
import { UndoBar, useUndoSlot } from './UndoBar';
import { OFFLINE_FULL_TEXT, refusedText, type DroppedOp } from './offline-cart';
import { hasRail } from '../ui/layout';
import { warning } from '../haptics';
import type { CartOp } from './offline-cart';
import { unitsText } from './model';
import { Block, Btn, Stepper, o } from './ui';
import { GstRows, useGstSplit, type GstSplit } from './gst';

/** Why a line cannot go as it is (Rulings 110, 244); never a stock word. */
const PROBLEM: Readonly<Record<NonNullable<CartLine['problem']>, string>> = {
  not_listed: 'No longer offered by GroNext. Remove it to go on.',
  price_on_request: 'Price on request. Contact GroNext team for this product.',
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
/**
 * Ruling 496: the subtotal card, pinned at the top once the cart scrolls, keeps clear of the folded
 * Duo's status column then (at rest it spans the page; elsewhere nothing changes).
 */
function PinnedClear({ children }: { children: ReactNode }) {
  const column = useStatusCorner();
  return column > 0 ? <PinnedClearLive column={column}>{children}</PinnedClearLive> : children;
}
function PinnedClearLive({ column, children }: { column: number; children: ReactNode }) {
  const scrolled = usePageScrolled();
  return <View style={scrolled ? { paddingRight: column } : undefined}>{children}</View>;
}

export function CartLineView({
  l,
  busy,
  onUnits,
  onRemove,
  onSave,
  onOpen,
  onSeeMore,
  onShare,
}: {
  l: CartLine;
  busy: boolean;
  onUnits: (n: number) => void;
  onRemove: () => void;
  /** Ruling 400: out of the cart into Saved for later (not for a line no longer offered). */
  onSave?: () => void;
  /** Owner 25-11: open the product page (the photo and the name). */
  onOpen?: () => void;
  /** Owner 27-11 (Amazon cart): the product's item group as a list. */
  onSeeMore?: () => void;
  /** Owner 27-11: share the product's details (never a price). */
  onShare?: () => void;
}) {
  const listed = l.problem !== 'not_listed';
  const open = listed ? onOpen : undefined;
  const bm = [l.product.brand, modelText(l.product.model)].filter(Boolean).join(' · ');
  // Ruling 496: on the folded Duo (440-599 pt) the four pills sit two by two at one width, not
  // three and a lone Share; a phone wraps them as before
  const winW = useWindow().width;
  // wide windows have room for the four in one row at their own width
  const grid = winW >= 440 && winW < MEDIUM_FROM;
  const pill = (label: string, a11y: string, onPress: () => void) => (
    <PressScale
      key={label}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      disabled={busy}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [c.pill, grid && c.pillCell, pressed && c.pillOn]}
    >
      <Text style={c.pillText}>{label}</Text>
    </PressScale>
  );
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
          {/* Ruling 424: the name in two lines at a word, then the line total */}
          <ClampedName style={c.name} lines={2}>
            {l.product.name}
          </ClampedName>
        </OpenProduct>
        {l.lineTotalInclGst && <PriceFig fig={rupees(l.lineTotalInclGst)} size={18} />}
        {bm !== '' && <Text style={c.each}>{bm}</Text>}
        {l.unitPriceInclGst && (
          <Text style={c.each}>{rupees(l.unitPriceInclGst)} each incl. GST</Text>
        )}
        {l.bundle && (
          <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
        )}
        {l.priceWas && l.unitPriceInclGst && (
          <Text style={c.was}>The price changed from {rupees(l.priceWas)} since you added it.</Text>
        )}
        {l.problem && <Text style={o.error}>{PROBLEM[l.problem]}</Text>}
        <View style={c.controls}>
          <Stepper
            units={l.units}
            onUnits={onUnits}
            disabled={busy || !listed}
            onDelete={onRemove}
            deleteLabel={`Remove ${l.product.name} from cart`}
          />
        </View>
        {/* owner 27-11 (Amazon app): Delete, Save for later, See more like this, Share */}
        <View style={c.pills}>
          {pill('Delete', `Delete ${l.product.name}`, onRemove)}
          {onSave && listed && pill('Save for later', `Save ${l.product.name} for later`, onSave)}
          {onSeeMore &&
            listed &&
            pill('See more like this', `See more like ${l.product.name}`, onSeeMore)}
          {onShare && listed && pill('Share', `Share ${l.product.name}`, onShare)}
        </View>
      </View>
    </View>
  );
}

/** A saved line's note (never a stock word). */
const SAVED_PROBLEM: Readonly<Record<NonNullable<CartLine['problem']>, string>> = {
  not_listed: 'No longer offered by GroNext.',
  price_on_request: 'Price on request. Contact GroNext team for this product.',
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
  // owner 27-11 (Amazon): a card in a two-column grid (Ruling 467: 3 or 4 on a wide window)
  const win = useWindow();
  // Ruling 482: in the cart's lines column the count follows that column's width
  const { cols } = usePaneGrid();
  return (
    <View
      style={win.wide ? [c.savedCard, { width: `${gridCellPct(cols) - 2}%` }] : c.savedCard}
      accessibilityLabel={l.product.name}
    >
      <OpenProduct
        name={l.product.name}
        onOpen={open}
        style={[c.savedArt, l.problem === 'not_listed' && c.gone]}
      >
        <Photo
          id={l.product.photo?.id}
          glyph={CATEGORY_GLYPH[l.product.category]}
          label={l.product.name}
        />
      </OpenProduct>
      <OpenProduct name={l.product.name} onOpen={open} style={c.nameBox}>
        <ClampedName style={c.savedName} lines={2}>
          {l.product.name}
        </ClampedName>
      </OpenProduct>
      {l.unitPriceInclGst && <PriceFig fig={rupees(l.unitPriceInclGst)} size={16} />}
      {l.unitPriceInclGst && <Text style={o.sub}>each, incl. GST</Text>}
      {l.bundle && (
        <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
      )}
      <Text style={o.sub}>{unitsText(l.units)}</Text>
      {l.problem && <Text style={o.error}>{SAVED_PROBLEM[l.problem]}</Text>}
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
        style={c.savedDel}
      >
        <Text style={c.pillLink}>Delete</Text>
      </Pressable>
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
  /** Deep review F3: waiting changes the server refused when they were sent (absent: none). */
  refused?: readonly DroppedOp[];
  onDismissRefused?: () => void;
  /** Review P1 point 39: the total's taxable value and GST (null: a line's rate is unknown). */
  gst?: GstSplit | null;
  /** Owner 25-11: a line's photo and name open the product page (absent: not links). */
  onProduct?: (productId: string) => void;
  /** Owner 27-11 (Amazon cart): a line's "See more like this" and "Share" (absent: none). */
  onSeeMore?: (productId: string) => void;
  onShare?: (line: CartLine) => void;
  /** Ruling 511: the subtotal card on the lines' 16 pt gutter (a Fold's width), not 8. */
  wideCart?: boolean;
  /** Schemes (owner 04-12-2026): the scheme banner over "Proceed to order" (absent: none). */
  schemeHint?: ReactNode;
}

/**
 * The cart, hook-free, as a list of blocks (the screen pins the subtotal while the lines scroll,
 * Ruling 429): the head, the subtotal and "Proceed to order", the lines, Saved for later.
 * `sticky` is the subtotal's place in the list (null when the cart is empty).
 */
export function cartBlocks({
  wideCart,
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
  refused = [],
  onDismissRefused,
  onShop,
  gst = null,
  onProduct,
  onSeeMore,
  onShare,
  schemeHint,
}: CartViewProps): { blocks: ReactElement[]; sticky: number | null } {
  const empty = cart.lines.length === 0 && waitingAdds === 0;
  const blocked = offline || pending > 0;
  const blocks: ReactElement[] = [
    <Band key="head" style={o.head}>
      <Text style={o.title} accessibilityRole="header">
        Shopping Cart
      </Text>
    </Band>,
  ];
  let sticky: number | null = null;
  if (refused.length > 0)
    blocks.push(
      <Block key="refused">
        <Text style={o.error} accessibilityRole="alert">
          {refusedText(refused)}
        </Text>
        {onDismissRefused && (
          <Pressable accessibilityRole="button" onPress={onDismissRefused} hitSlop={12}>
            <Text style={o.link}>OK</Text>
          </Pressable>
        )}
      </Block>,
    );
  if (empty)
    blocks.push(
      // owner 27-11: Amazon's empty cart (the rails follow on the screen)
      <Block key="empty">
        <View style={c.empty}>
          <View style={c.emptyArt}>
            <Icon name="cart" size={44} color={t.ink600} />
          </View>
          <View style={c.emptyText}>
            <Text style={c.emptyTitle} accessibilityRole="header">
              Your myGroNext Cart is empty
            </Text>
            <Text style={o.sub}>Add products from Shop and they show here.</Text>
            {onShop && (
              <PressScale
                accessibilityRole="button"
                onPress={onShop}
                style={[o.btn, o.gold, c.emptyGo]}
              >
                <Text style={o.btnText}>Go to Shop</Text>
              </PressScale>
            )}
          </View>
        </View>
      </Block>,
    );
  else {
    sticky = blocks.length;
    blocks.push(
      // Ruling 429: the subtotal as a floating card, pinned while the lines scroll
      // Ruling 495: the band behind the card reaches the screen edge (Band), the card stays clear
      <Band key="subtotal" style={[c.sumWrap, wideCart && c.sumWrapWide]}>
        <PinnedClear>
          <View style={c.sumCard} accessibilityLabel="Cart total">
            {/* owner 27-11 (Amazon): "Subtotal (N items): ₹X" on one line, "incl. GST" under it;
              review P1 point 45: the cart's one total card */}
            <View
              style={c.subtotalRow}
              accessible
              accessibilityLabel={`${subtotalLabel(cart.units)} ${rupees(cart.totalInclGst)} incl. GST`}
            >
              <Text style={c.subtotal}>{subtotalLabel(cart.units)} </Text>
              <PriceFig fig={rupees(cart.totalInclGst)} size={22} />
            </View>
            <Text style={c.inclGst}>incl. GST</Text>
            {/* review P1 point 39: the taxable value and GST, when every line's rate is known */}
            {gst && <GstRows split={gst} />}
            {schemeHint}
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
                Some lines cannot be sent. Remove them or contact GroNext team.
              </Text>
            )}
          </View>
        </PinnedClear>
      </Band>,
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
            onSeeMore={onSeeMore ? () => onSeeMore(l.product.id) : undefined}
            onShare={onShare ? () => onShare(l) : undefined}
          />
        ))}
        <Text style={c.listSubtotal}>
          {subtotalLabel(cart.units)}{' '}
          <Text style={c.listSubtotalFig}>{rupees(cart.totalInclGst)}</Text>
        </Text>
      </Block>,
    );
  }
  if (cart.saved.length > 0)
    blocks.push(
      <Block key="saved" label="Saved for later">
        <Text style={o.h2} accessibilityRole="header">
          Saved for later ({itemsText(cart.saved.length)})
        </Text>
        <View style={c.savedGrid}>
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
        </View>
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
  onList,
  onScheme,
}: {
  /** Absent when the screen is a tab (the Cart tab, Ruling 348): no back row. */
  backLabel?: string;
  onBack?: () => void;
  onReview: () => void;
  onOrders: () => void;
  onShop?: () => void;
  /** Owner 25-11: open a line's product page (absent: a role without Shop). */
  onProduct?: (productId: string) => void;
  /** Owner 27-11: "See more like this" opens the product's item group (absent: none). */
  onList?: (q: ListQuery) => void;
  /** Schemes: the banner opens its scheme (absent: the banner is not a link). */
  onScheme?: (code: string) => void;
}) {
  const { q, cart, waitingAdds, pending } = useCart(true);
  const refused = useRefused();
  const contentW = useContentWidth();
  // owner 27-11: the line's item group, read from its product page (cached by the API)
  const seeMore = async (productId: string) => {
    if (!onList) return;
    try {
      const r = await apiGet(productPath(productId), ProductResponse);
      onList({ group: r.data.group.slug });
    } catch (err) {
      setError(errorText(err));
    }
  };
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
      const epoch = queryCache.epoch(); // not kept if the store is switched meanwhile
      keepCart(await fn(), epoch);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const state: 'loading' | 'ok' | 'error' =
    cart !== null ? 'ok' : q.state === 'loading' ? 'loading' : 'error';
  // Ruling 547: the latest removal, undoable for about 5 s (gone when the cart is left)
  const undo = useUndoSlot();
  // Ruling 396: online, a change goes to the server; offline it waits on this phone.
  const change = async (op: CartOp) => {
    if (busy) return;
    const gone = op.kind === 'remove' ? cart?.lines.find((l) => l.id === op.lineId) : undefined;
    setBusy(true);
    setError('');
    try {
      const r = await changeCart(op);
      if (gone && r.note !== OFFLINE_FULL_TEXT)
        undo.offer({
          lineId: gone.id,
          productId: gone.product.id,
          units: gone.units,
          name: gone.product.name,
        });
      if (r.note === OFFLINE_FULL_TEXT) setError(r.note);
    } catch (err) {
      warning();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // Undo acts at once: the line comes back with the units it had (offline too).
  const putBack = async () => {
    const r = undo.take();
    if (!r) return;
    setError('');
    try {
      const x = await undoRemove(r);
      if (x.note === OFFLINE_FULL_TEXT) setError(x.note);
    } catch (err) {
      warning();
      setError(errorText(err));
    }
  };
  const before: ReactElement[] = [];
  if (backLabel !== undefined && onBack)
    before.push(<BackRow join key="back" label={backLabel} onPress={onBack} />);
  if (state === 'loading')
    before.push(
      <Text key="loading" style={c.notice}>
        Loading your cart…
      </Text>,
    );
  if (state === 'error')
    before.push(
      <Band key="error" style={c.noticeBox}>
        <Text style={o.error}>Your cart could not be loaded.</Text>
        <Pressable accessibilityRole="button" onPress={q.retry}>
          <Text style={o.link}>Try again</Text>
        </Pressable>
      </Band>,
    );
  const view =
    state === 'ok' && cart
      ? cartBlocks({
          wideCart: contentW >= 520,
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
          refused,
          onDismissRefused: clearRefused,
          onReview,
          onOrders,
          onShop,
          gst,
          schemeHint: (
            <CartSchemeBanner
              signature={`${cart.units}:${cart.totalInclGst}:${cart.lines.map((l) => l.id).join(',')}`}
              onOpen={onScheme}
            />
          ),
          onProduct,
          onSeeMore: onList ? (id) => void seeMore(id) : undefined,
          onShare: (l) =>
            void shareProduct({
              id: l.product.id,
              name: l.product.name,
              brand: l.product.brand,
              model: l.product.model,
              photo: l.product.photo,
            }),
        })
      : { blocks: [], sticky: null };
  // Ruling 482: on a medium or expanded window the subtotal card and "Proceed to order" move to a
  // right column (62 / 38); the lines, Saved for later and the rails stay in the left one.
  const win = useWindow();
  const widths = cartWidths(paneTotal(win.width));
  const inset = useRightInset();
  // Ruling 488: the summary column is at the right edge, under the open Duo's clock column; its
  // content keeps the device's right inset clear (its background still reaches the edge)
  const safe = useSafeAreaInsets();
  const deviceRight = safe.right;
  const summary =
    cartSplit(win.width) && view.sticky !== null ? view.blocks[view.sticky] : undefined;
  const blocks = summary ? view.blocks.filter((b) => b !== summary) : view.blocks;
  // Ruling 429: the subtotal card stays pinned at the top while the lines scroll
  return (
    <View style={[o.scroll, summary !== undefined && c.split]}>
      {/* Ruling 478: the lines pane is not at the screen edge; the summary (right) is */}
      <EdgeInsetContext.Provider value={summary ? 0 : null}>
        <PaneWidthContext.Provider value={summary ? widths.main : null}>
          <EdgeScroll
            style={
              summary
                ? [o.scroll, c.mainPane, { width: widths.main, flexBasis: widths.main }]
                : o.scroll
            }
            contentContainerStyle={o.gap}
            stickyHeaderIndices={
              view.sticky === null || summary ? undefined : [before.length + view.sticky]
            }
          >
            {[
              ...before,
              ...blocks,
              // owner 27-11 (Amazon): also bought, related, buy again, recently viewed, new launches
              state === 'ok' ? (
                <CartExtras key="extras" cart={cart} onProduct={onProduct} onShop={onShop} />
              ) : null,
            ]}
          </EdgeScroll>
        </PaneWidthContext.Provider>
      </EdgeInsetContext.Provider>
      {summary && (
        <EdgeScroll
          style={[c.sidePane, { width: widths.side + inset }]}
          contentContainerStyle={deviceRight > 0 ? [o.gap, { paddingRight: deviceRight }] : o.gap}
          accessibilityLabel="Order summary"
        >
          {summary}
        </EdgeScroll>
      )}
      {/* Ruling 547: over the lines only (never over the summary column and its button), just
          above the tab bar; on the rail layout clear of the home indicator */}
      {undo.removed && (
        <UndoBar
          removed={undo.removed}
          onUndo={() => void putBack()}
          bottom={12 + (hasRail(win.width) ? safe.bottom : 0)}
          right={summary ? widths.side + inset + 8 : 8}
        />
      )}
    </View>
  );
}

const c = StyleSheet.create({
  split: { flexDirection: 'row' },
  mainPane: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  sidePane: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', backgroundColor: t.floor },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  // owner 27-11 (Amazon cart): a bigger photo
  thumb: { width: 96, height: 96, borderRadius: 8, overflow: 'hidden' },
  main: { flex: 1, gap: 3 },
  // Owner 25-11: the brand and name (a link to the product when it can open)
  nameBox: { gap: 3 },
  openTarget: { minHeight: TARGET },
  brand: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  name: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink900 },
  each: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  subtotalRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  subtotal: { fontFamily: fontFamily.regular, fontSize: 16, color: t.ink900 },
  // owner 27-11 (Amazon app): Delete, Save for later, See more like this, Share as small
  // outlined pills (36 tall, 44 with the hit slop)
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  pill: {
    minHeight: 36,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  pillCell: { flexBasis: '45%', flexGrow: 1, alignItems: 'center' },
  pillOn: { backgroundColor: t.floor },
  pillText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink900 },
  pillLink: { fontFamily: fontFamily.regular, fontSize: 13, color: t.link },
  inclGst: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
  listSubtotal: {
    paddingTop: 12,
    textAlign: 'right',
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  listSubtotalFig: { fontFamily: fontFamily.bold },
  savedGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  savedCard: {
    width: '48%',
    flexGrow: 1,
    gap: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  savedArt: { width: '100%', aspectRatio: 1, borderRadius: 6, overflow: 'hidden' },
  savedName: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.link },
  savedDel: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 8 },
  emptyArt: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.floor,
  },
  emptyText: { flex: 1, gap: 4 },
  emptyTitle: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 24, color: t.ink900 },
  emptyGo: { marginTop: 8 },
  // Ruling 429: the subtotal as a floating white card
  sumWrap: { paddingHorizontal: 6, paddingVertical: 0, backgroundColor: t.floor },
  // Ruling 511: from a Fold's width the card sits on the lines' 16 pt gutter
  sumWrapWide: { paddingHorizontal: 16 },
  sumCard: {
    paddingHorizontal: 10,
    paddingTop: 14,
    paddingBottom: 14,
    borderRadius: 12,
    backgroundColor: t.cardBg,
    ...lift,
  },
  price: {
    marginTop: 2,
    fontFamily: fontFamily.bold,
    fontSize: 18,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  was: { fontFamily: fontFamily.regular, fontSize: 13, color: t.amber800 },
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
