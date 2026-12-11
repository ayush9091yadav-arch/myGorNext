import { PressScale } from '../ui/PressScale';
import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { CartSchemeBanner } from '../schemes/Hints';
import {
  AccessibilityInfo,
  Text,
  View,
  StyleSheet,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Pressable } from '../ui/Press';
import { foldNext, reduceMotionNow } from '../ui/motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EdgeScroll, Band } from '../ui/Bleed';
import { PaneWidthContext } from '../ui/PaneWidth';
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
  addOnLabel,
  itemsText,
  modelText,
  rupees,
  subtotalLabel,
  type Cart,
  type CartLine,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { CartExtras } from './CartExtras';
import { BackRow, ClampedName, Photo, PriceFig, CATEGORY_GLYPH } from '../shop/ui';
import { fontFamily, lift, r, t, TARGET } from '../theme';
import { queryCache } from '../offline/cache';
import { useOfflineStatus } from '../offline/useOffline';
import { OFFLINE_TEXT } from '../wishlist/WishlistScreen';
import { errorText, orderingApi } from './api';
import { changeCart, clearRefused, keepCart, undoRemove, useCart, useRefused } from './cart-store';
import { UndoRowView, useUndoSlot } from './UndoBar';
import { backAnnounce, listChanged, undoAnnounce, type Removed } from './cart-undo';
import { OFFLINE_FULL_TEXT, refusedText, type DroppedOp } from './offline-cart';
import { warning } from '../haptics';
import type { CartOp } from './offline-cart';
import { unitsText } from './model';
import { Block, Btn, Stepper, o } from './ui';
import { GstRows, useGstSplit, type GstSplit } from './gst';
import { pressedFx } from '../ui/ds';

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
      style={({ pressed }) => [style, c.openTarget, pressed && pressedFx]}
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

/**
 * Ruling 551: the cart's one action shape, a compact white outlined pill at its own width (36
 * tall, 44 with the hit slop). Delete, Save for later, Move to cart (`strong`) and a saved Delete.
 * Busy: not pressable, not dimmed (busy lasts a moment; dimming would flicker).
 */
function Pill({
  label,
  a11y,
  busy,
  onPress,
  strong = false,
}: {
  label: string;
  a11y: string;
  busy: boolean;
  onPress: () => void;
  strong?: boolean;
}) {
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [c.pill, pressed && c.pillOn]}
    >
      <Text style={[c.pillText, strong && c.pillStrong]} numberOfLines={1}>
        {label}
      </Text>
    </PressScale>
  );
}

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
  const listed = l.problem !== 'not_listed';
  const open = listed ? onOpen : undefined;
  const bm = [l.product.brand, modelText(l.product.model)].filter(Boolean).join(' · ');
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
        {/* Ruling 551 (owner 09-12): Delete and Save for later only; See more like this and Share
            left the cart (Share stays on the product page) */}
        <View style={c.pills}>
          <Pill label="Delete" a11y={`Delete ${l.product.name}`} busy={busy} onPress={onRemove} />
          {onSave && listed && (
            <Pill
              label="Save for later"
              a11y={`Save ${l.product.name} for later`}
              busy={busy}
              onPress={onSave}
            />
          )}
        </View>
      </View>
    </View>
  );
}

/** A saved line's note (never a stock word); a state, not an error (Ruling 551). */
const SAVED_PROBLEM: Readonly<Record<NonNullable<CartLine['problem']>, string>> = {
  not_listed: 'No longer offered by GroNext.',
  price_on_request: 'Price on request. Contact GroNext team for this product.',
  price_held: 'Prices are being updated. Try again in a while.',
};

/**
 * Ruling 400, amended by Ruling 551: one Saved for later row, hook-free, built like a cart line
 * (96 photo, the name in ink, the price, the meta) with Move to cart and Delete pills. A product
 * no longer offered, or on price request, offers Delete only. Every width: one full-width list.
 */
export function SavedLineView({
  l,
  busy,
  onMove,
  onDelete,
  onOpen,
  last = false,
}: {
  l: CartLine;
  busy: boolean;
  onMove: () => void;
  onDelete: () => void;
  /** Owner 25-11: open the product page (the photo and the name). */
  onOpen?: () => void;
  /** The list's last row: no divider under it. */
  last?: boolean;
}) {
  const gone = l.problem === 'not_listed';
  const movable = !gone && l.problem !== 'price_on_request';
  const open = gone ? undefined : onOpen;
  const bm = [l.product.brand, modelText(l.product.model)].filter(Boolean).join(' · ');
  // a product no longer offered: its name in grey
  const look = gone ? faded : c;
  return (
    <View style={[c.line, last && c.lastRow]} accessibilityLabel={l.product.name}>
      <OpenProduct name={l.product.name} onOpen={open} style={[c.thumb, gone && c.gone]}>
        <Photo
          id={l.product.photo?.id}
          glyph={CATEGORY_GLYPH[l.product.category]}
          label={l.product.name}
        />
      </OpenProduct>
      <View style={c.main}>
        <OpenProduct name={l.product.name} onOpen={open} style={c.nameBox}>
          <ClampedName style={look.name} lines={2}>
            {l.product.name}
          </ClampedName>
        </OpenProduct>
        {l.unitPriceInclGst && <PriceFig fig={rupees(l.unitPriceInclGst)} size={18} />}
        {bm !== '' && !gone && <Text style={c.each}>{bm}</Text>}
        <Text style={o.sub}>
          {l.unitPriceInclGst ? 'each incl. GST · ' : ''}
          {unitsText(l.units)}
        </Text>
        {l.bundle && (
          <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
        )}
        {l.problem && <Text style={c.savedNote}>{SAVED_PROBLEM[l.problem]}</Text>}
        <View style={c.pills}>
          {movable && (
            <Pill
              label="Move to cart"
              a11y={`Move ${l.product.name} to cart`}
              busy={busy}
              onPress={onMove}
              strong
            />
          )}
          <Pill label="Delete" a11y={`Delete ${l.product.name}`} busy={busy} onPress={onDelete} />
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
  /** Deep review F3: waiting changes the server refused when they were sent (absent: none). */
  refused?: readonly DroppedOp[];
  onDismissRefused?: () => void;
  /** Review P1 point 39: the total's taxable value and GST (null: a line's rate is unknown). */
  gst?: GstSplit | null;
  /** Owner 25-11: a line's photo and name open the product page (absent: not links). */
  onProduct?: (productId: string) => void;
  /** Ruling 511: the subtotal card on the lines' 16 pt gutter (a Fold's width), not 8. */
  wideCart?: boolean;
  /** Schemes (owner 04-12-2026): the scheme banner over "Proceed to order" (absent: none). */
  schemeHint?: ReactNode;
  /** Ruling 547 (amended): the latest removal, shown in its line's place with Undo (absent: none). */
  removed?: Removed | null;
  onUndo?: () => void;
  /** Ruling 551: the Undo row and the pinned total card, measured to keep the row in view. */
  undoRef?: Ref<ComponentRef<typeof View>>;
  sumRef?: Ref<ComponentRef<typeof View>>;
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
  schemeHint,
  removed = null,
  onUndo,
  undoRef,
  sumRef,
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
  const undoRow =
    removed && onUndo ? (
      <UndoRowView key="undo" removed={removed} onUndo={onUndo} rowRef={undoRef} bare={empty} />
    ) : null;
  // the last line removed: its row stays over the empty cart, in its own block
  if (empty && undoRow) blocks.push(<Block key="undo">{undoRow}</Block>);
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
          <View ref={sumRef} style={c.sumCard} accessibilityLabel="Cart total">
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
            {/* Ruling 553 (review S9): "Saving your cart changes…" shares the "incl. GST" line
                (right side), so a units tap never moves the card and no blank band is kept */}
            <View style={c.inclRow}>
              <Text style={c.inclGst}>incl. GST</Text>
              {!offline && (
                <Text
                  numberOfLines={1}
                  style={[o.sub, c.savingText, pending > 0 ? null : c.quiet]}
                  accessibilityElementsHidden={pending === 0}
                  importantForAccessibility={pending > 0 ? 'auto' : 'no-hide-descendants'}
                >
                  Saving your cart changes…
                </Text>
              )}
            </View>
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
        {lineRows(cart.lines, removed, undoRow, (l) => (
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
        {/* Ruling 551: the count is secondary (regular, ink600) */}
        <Text
          style={[o.h2, c.savedHead]}
          accessibilityRole="header"
          accessibilityLabel={`Saved for later, ${itemsText(cart.saved.length)}`}
        >
          Saved for later <Text style={c.savedCount}>({itemsText(cart.saved.length)})</Text>
        </Text>
        {cart.saved.map((l, i) => (
          <SavedLineView
            key={l.id}
            l={l}
            busy={busy}
            last={i === cart.saved.length - 1}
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
      <Pressable
        accessibilityRole="link"
        onPress={onOrders}
        style={({ pressed }) => [c.ordersLink, pressed && pressedFx]}
      >
        <Text style={o.link}>Your orders</Text>
      </Pressable>
    </Block>,
  );
  return { blocks, sticky };
}

/** The lines, with the removal's Undo row in the removed line's place (Ruling 547, amended). */
function lineRows(
  lines: readonly CartLine[],
  removed: Removed | null,
  undoRow: ReactElement | null,
  row: (l: CartLine) => ReactElement,
): ReactElement[] {
  const out = lines.map(row);
  if (undoRow) {
    const at = Math.min(Math.max(removed?.at ?? out.length, 0), out.length);
    out.splice(at, 0, undoRow);
  }
  return out;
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
  /** Schemes: the banner opens its scheme (absent: the banner is not a link). */
  onScheme?: (code: string) => void;
}) {
  const { q, cart, waitingAdds, pending } = useCart(true);
  const refused = useRefused();
  const contentW = useContentWidth();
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
      const next = await fn();
      foldNext(); // Ruling 551: the list closes up (none with Reduce Motion)
      keepCart(next, epoch);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const state: 'loading' | 'ok' | 'error' =
    cart !== null ? 'ok' : q.state === 'loading' ? 'loading' : 'error';
  // Ruling 551 (amends 547): the latest removal, undoable in the line's place until the list of
  // lines changes again (not a units change), Undo, or the cart is left
  const undo = useUndoSlot();
  const ids = cart?.lines.map((l) => l.id) ?? null;
  const idsKey = ids?.join(',') ?? null;
  const prevIds = useRef<string[] | null>(null);
  useEffect(() => {
    if (ids === null) return;
    const r = undo.removed;
    if (prevIds.current && r && listChanged(prevIds.current, ids, r)) undo.clear();
    prevIds.current = ids;
    // ids is read through its key (idsKey)
  }, [idsKey]);
  // Ruling 551: after the swap the row stays in view, 8 pt under the pinned total card (or the
  // scroller's top); animated, or at once with Reduce Motion
  const scroll = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const undoRef = useRef<ComponentRef<typeof View>>(null);
  const sumRef = useRef<ComponentRef<typeof View>>(null);
  const pinnedRef = useRef(false);
  useEffect(() => {
    if (!undo.removed) return;
    const h = setTimeout(() => {
      const row = undoRef.current;
      const sv = scroll.current;
      if (!row || !sv) return;
      const go = (limit: number) =>
        row.measureInWindow((_x, y) => {
          const want = limit + 8;
          if (y >= want) return;
          sv.scrollTo({
            y: Math.max(0, scrollY.current - (want - y)),
            animated: !reduceMotionNow(),
          });
        });
      const sum = pinnedRef.current ? sumRef.current : null;
      if (sum) sum.measureInWindow((_x, y, _w, h2) => go(y + h2));
      else sv.measureInWindow((_x, y) => go(y));
    }, 240); // after the 200 ms fold
    return () => clearTimeout(h);
  }, [undo.removed]);
  // Ruling 396: online, a change goes to the server; offline it waits on this phone.
  const change = async (op: CartOp) => {
    if (busy) return;
    const at = op.kind === 'remove' ? (cart?.lines.findIndex((l) => l.id === op.lineId) ?? -1) : -1;
    const gone = at >= 0 ? cart?.lines[at] : undefined;
    setBusy(true);
    setError('');
    try {
      const r = await changeCart(op);
      if (gone && r.note !== OFFLINE_FULL_TEXT) {
        undo.offer({
          lineId: gone.id,
          productId: gone.product.id,
          units: gone.units,
          name: gone.product.name,
          at,
        });
        // Ruling 551: spoken once on both platforms (no live region)
        AccessibilityInfo.announceForAccessibility(undoAnnounce(gone.product));
      }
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
      else AccessibilityInfo.announceForAccessibility(backAnnounce(r));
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
          removed: undo.removed,
          onUndo: () => void putBack(),
          undoRef,
          sumRef,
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
  // the total card is pinned over the lines (not in a side column)
  pinnedRef.current = view.sticky !== null && summary === undefined;
  // Ruling 429: the subtotal card stays pinned at the top while the lines scroll
  return (
    <View style={[o.scroll, summary !== undefined && c.split]}>
      {/* Ruling 478: the lines pane is not at the screen edge; the summary (right) is */}
      <EdgeInsetContext.Provider value={summary ? 0 : null}>
        <PaneWidthContext.Provider value={summary ? widths.main : null}>
          <EdgeScroll
            ref={scroll}
            onScroll={(e) => {
              scrollY.current = e.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={32}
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
    </View>
  );
}

const c = StyleSheet.create({
  /** Kept in place, unseen (Ruling 553). */
  quiet: { opacity: 0 },
  inclRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  savingText: { flexShrink: 1, marginLeft: 'auto', fontSize: 13, lineHeight: 17 },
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
  // Ruling 551: the compact pill (Delete, Save for later, Move to cart, a saved Delete): its own
  // width, 36 tall (44 with the hit slop), Amazon's secondary colours
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  pill: {
    minHeight: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: r.pill,
    backgroundColor: t.btnSecondary,
  },
  pillOn: { backgroundColor: t.btnSecondaryPressed },
  pillText: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20, color: t.ink900 },
  pillStrong: { fontFamily: fontFamily.semibold },
  inclGst: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
  listSubtotal: {
    paddingTop: 12,
    textAlign: 'right',
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  listSubtotalFig: { fontFamily: fontFamily.bold },
  // Ruling 551: Saved for later as rows like the cart lines
  lastRow: { borderBottomWidth: 0, paddingBottom: 0 },
  savedNote: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 18, color: t.ink700 },
  savedHead: { marginBottom: 0 },
  savedCount: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink600 },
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
  // Ruling 511 with the card system: at every width the total card has the lines card's 6 pt
  // inset, so its words stay on the 16 pt gutter (it sat 16 in when the lines were a band)
  sumWrapWide: { paddingHorizontal: 6 },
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

/** Ruling 551: a saved product no longer offered reads grey (the same name style otherwise). */
const faded = StyleSheet.create({
  name: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: t.ink600 },
});
