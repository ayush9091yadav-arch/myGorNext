import { holdOrdering } from './busy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SkeletonListRows } from '../ui/Skeleton';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band, useEdgePad } from '../ui/Bleed';
import {
  INVALIDATES,
  ORDER_STATUS_DELAY_NOTE,
  PLACE_ORDER_OFFLINE,
  REMARKS_MAX,
  addOnLabel,
  modelText,
  cleanPartnerRef,
  cleanRemarks,
  deliveryDraft,
  draftBody,
  fitDraft,
  orderErrorText,
  remarksProblem,
  rupees,
  shipToLabel,
  PARTNER_REF_RE,
  type DeliveryDraft,
  type OrderDetail,
  type OrderReview,
  type OrderReviewBody,
  type PickupOptions,
  type PickupView,
  type ShipTo,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { BackRow, CATEGORY_GLYPH, ClampedName, Photo, PriceFig } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { queryCache } from '../offline/cache';
import { DeliveryChoiceView, PickupBlockText, RadioMark, optStyles } from './Delivery';
import { useOfflineStatus } from '../offline/useOffline';
import { success, warning } from '../haptics';
import { Enter, PopIn } from '../ui/Enter';
import { ORDER_MAYBE_SENT, errorCode, errorText, orderingApi, outcomeUnknown } from './api';
import { unitsText } from './model';
import { Block, Btn, o } from './ui';
import { useReadable } from '../ui/Readable';
import { GstRows, useGstSplit, type GstSplit } from './gst';
import { pressedFx } from '../ui/ds';

/** The ship-to picker: the firm's SAP addresses only (Ruling 247). */
export function ShipToPicker({
  items,
  value,
  onPick,
  disabled,
  open = false,
  onOpen,
}: {
  items: readonly ShipTo[];
  value: string | null;
  onPick: (id: string) => void;
  disabled: boolean;
  /** The full list is open (Change was tapped); closed, only the chosen address shows. */
  open?: boolean;
  onOpen?: (open: boolean) => void;
}) {
  const cur = items.find((a) => a.id === value) ?? items[0];
  if (!open && cur)
    return (
      <View style={v.picker}>
        <View style={[optStyles.opt, optStyles.optOn, v.addr]} accessibilityLabel="Deliver to">
          <View style={[o.grow, v.addrBody]}>
            <View style={v.addrHead}>
              <Text style={v.addrName}>{shipToLabel(cur.name)}</Text>
              {cur.isDefault && <Text style={v.tag}>Default</Text>}
            </View>
            {cur.lines.length > 0 && <Text style={v.addrLines}>{cur.lines.join(', ')}</Text>}
          </View>
          {items.length > 1 && onOpen && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change the delivery address"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => onOpen(true)}
              hitSlop={8}
              style={({ pressed }) => [v.change, pressed && pressedFx]}
            >
              <Text style={v.changeText}>Change</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Deliver to" style={v.picker}>
      {items.map((a) => {
        const on = a.id === value;
        return (
          <Pressable
            key={a.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
            disabled={disabled}
            onPress={() => {
              onPick(a.id);
              onOpen?.(false);
            }}
            style={({ pressed }) => [
              optStyles.opt,
              v.addr,
              on && optStyles.optOn,
              pressed && pressedFx,
            ]}
          >
            <View style={v.addrMark}>
              <RadioMark on={on} />
            </View>
            <View style={[o.grow, v.addrBody]}>
              <View style={v.addrHead}>
                <Text style={v.addrName}>{shipToLabel(a.name)}</Text>
                {a.isDefault && <Text style={v.tag}>Default</Text>}
              </View>
              {a.lines.length > 0 && <Text style={v.addrLines}>{a.lines.join(', ')}</Text>}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The booking as chosen, in the words the order will show (null until it is complete). */
function bookedView(dr: DeliveryDraft, opts: PickupOptions): PickupView | null {
  const ok = draftBody(dr);
  if (!ok.ok) return null;
  const p = ok.body.pickup;
  const branch = opts.branches.find((b) => b.code === p.branch);
  const slot = opts.days.find((x) => x.date === p.date)?.slots.find((x) => x.code === p.slot);
  if (!branch || !slot) return null;
  const c = p.collector;
  return {
    branch: p.branch,
    branchName: branch.name,
    date: p.date,
    slot: p.slot,
    slotLabel: slot.label,
    collector:
      c === undefined
        ? null
        : { name: c.name ?? null, phone: c.phone ?? null, vehicle: c.vehicle ?? null },
  };
}

/** Review P1 point 48: said above "Send order request" (web and phone). */
export const NEXT_STEP_TEXT = 'GroNext team confirms the order. You will see each step in Orders.';

/**
 * M3 (UX review 09-12-2026; decision 102): the prices here are today's app prices; the approved
 * order and the invoice may differ, and the invoice price is final. One quiet line, never a
 * promise.
 */
export const FINAL_PRICE_TEXT =
  'Prices shown are today’s. The approved order or invoice price can differ; the invoice price is final.';

/**
 * Review P1 (P0 point 46's leftover): the phone's checkout marker. Its real steps are the cart
 * (done), this one screen for delivery and review, and the order sent; it never claims a separate
 * review step it does not have.
 */
export const PHONE_CHECKOUT_STEPS = ['Cart', 'Delivery', 'Review'] as const;

/** Owner 28-11: Delivery, then "Review your order" (Amazon): step 2 or 3 of Cart, Delivery, Review. */
export function CheckoutSteps({ at = 1 }: { at?: 1 | 2 }) {
  return (
    <View style={v.steps} accessibilityLabel={`Step ${at + 1} of 3: ${PHONE_CHECKOUT_STEPS[at]}`}>
      {PHONE_CHECKOUT_STEPS.map((label, i) => (
        <View key={label} style={v.step}>
          <View style={[v.stepN, i === at && v.stepOn, i < at && v.stepDone]}>
            <Text style={[v.stepNText, i === at && v.stepNTextOn]}>{i + 1}</Text>
          </View>
          <Text style={[v.stepText, i === at && v.stepTextOn]}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** A block's heading with its own "Change" on the right (Ruling 446: an edit link per block). */
function BlockHead({
  title,
  change,
}: {
  title: string;
  change?: { label: string; onPress: () => void; disabled: boolean };
}) {
  return (
    <View style={v.blockHead}>
      <Text style={[o.h2, v.blockTitle]} accessibilityRole="header">
        {title}
      </Text>
      {change && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={change.label}
          accessibilityState={{ disabled: change.disabled }}
          disabled={change.disabled}
          onPress={change.onPress}
          hitSlop={8}
          style={({ pressed }) => [v.change, pressed && pressedFx]}
        >
          <Text style={v.changeText}>Change</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Review & submit, hook-free (Rulings 247-253; redesign Ruling 446). One screen, top to bottom:
 * how it comes, the items (photos, units × price, each line's total, Change back to the cart),
 * the note, the total with its GST split and what happens next; "Send order request" with the
 * total stays in a bar at the foot of the screen.
 */
export function ReviewView({
  review,
  shipTos,
  shipToId,
  onShipTo,
  remarks,
  onRemarks,
  partnerRef,
  onRef,
  busy,
  error,
  onSend,
  offline = false,
  how,
  gst = null,
  onEditCart,
  top,
  barHeight = 96,
  onBarLayout,
  keyboardOpen = false,
  stage = 'delivery',
  onContinue,
  onChangeDelivery,
  addrOpen = false,
  onAddrOpen,
}: {
  /** Owner 28-11: "delivery" (how, address, note, Continue) then "review" (Review your order). */
  stage?: 'delivery' | 'review';
  onContinue?: () => void;
  /** The review's Change on Delivery and Your note: back to the delivery stage. */
  onChangeDelivery?: () => void;
  addrOpen?: boolean;
  onAddrOpen?: (open: boolean) => void;
  review: OrderReview;
  shipTos: readonly ShipTo[];
  shipToId: string | null;
  onShipTo: (id: string) => void;
  remarks: string;
  onRemarks: (s: string) => void;
  partnerRef: string;
  onRef: (s: string) => void;
  busy: boolean;
  error: string;
  onSend: () => void;
  /** Ruling 396: no connection: the order cannot be sent (and is never kept to send later). */
  offline?: boolean;
  /** Review P1 point 39: the total's taxable value and GST (null: a line's rate is unknown). */
  gst?: GstSplit | null;
  /** Ruling 402: delivery or self-pickup; without it, delivery only (as before). */
  how?: {
    draft: DeliveryDraft;
    onDraft: (d: DeliveryDraft) => void;
    options: PickupOptions | null;
    optionsError?: boolean;
    now: number;
  };
  /** Ruling 446: the items' Change, back to the cart (absent: no Change). */
  onEditCart?: () => void;
  /** What sits above the screen's content inside its scroll (the back row). */
  top?: ReactNode;
  /** The bar's measured height, so the last block scrolls clear of it (review, Ruling 446). */
  barHeight?: number;
  onBarLayout?: (height: number) => void;
  /** While the keyboard is up the bar steps aside (it would cover the field being typed in). */
  keyboardOpen?: boolean;
}) {
  const pickup = how?.draft.fulfilment === 'pickup';
  const booked = pickup && how?.options ? bookedView(how.draft, how.options) : null;
  const addresses = (
    <>
      <ShipToPicker
        items={shipTos}
        value={shipToId}
        onPick={onShipTo}
        disabled={busy}
        open={addrOpen}
        onOpen={onAddrOpen}
      />
      <Text style={o.sub}>
        Addresses come from your GroNext account. To add one, contact GroNext team.
      </Text>
    </>
  );
  const sendOff = (!pickup && shipToId === null) || offline;
  const reviewing = stage === 'review';
  const shipTo = shipTos.find((a) => a.id === shipToId);
  const hasNote = remarks.trim() !== '' || partnerRef.trim() !== '';
  const edgePad = useEdgePad();
  // Ruling 484: wide, the blocks are one readable column, not 870 pt-wide forms
  const readable = useReadable();
  return (
    <View style={v.screen}>
      <EdgeScroll
        style={o.scroll}
        contentContainerStyle={readable(o.gap)}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {top}
        <Band style={o.head}>
          <Text style={o.title} accessibilityRole="header">
            {reviewing ? 'Review your order' : 'Delivery'}
          </Text>
          <CheckoutSteps at={reviewing ? 2 : 1} />
        </Band>
        {!reviewing &&
          (how ? (
            <Block label="How do you want it?">
              <DeliveryChoiceView
                draft={how.draft}
                onDraft={how.onDraft}
                options={how.options}
                optionsError={how.optionsError ?? false}
                disabled={busy}
                now={how.now}
              >
                {addresses}
              </DeliveryChoiceView>
            </Block>
          ) : (
            <Block label="Deliver to">
              <Text style={o.h2} accessibilityRole="header">
                Deliver to
              </Text>
              {addresses}
            </Block>
          ))}
        {reviewing && (
          <Block label="Delivery">
            <BlockHead
              title="Delivery"
              change={
                onChangeDelivery
                  ? { label: 'Change how you get it', onPress: onChangeDelivery, disabled: busy }
                  : undefined
              }
            />
            <Text style={v.factKey}>Method</Text>
            <Text style={v.factVal}>{pickup ? "I'll collect" : 'Delivery to my shop'}</Text>
            {pickup && booked && (
              <View accessibilityLabel="Your pickup" style={v.fact}>
                <PickupBlockText p={booked} />
              </View>
            )}
            {!pickup && shipTo && (
              <View style={v.fact}>
                <Text style={v.factKey}>Deliver to</Text>
                <Text style={v.addrName}>{shipToLabel(shipTo.name)}</Text>
                {shipTo.lines.length > 0 && (
                  <Text style={v.addrLines}>{shipTo.lines.join(', ')}</Text>
                )}
              </View>
            )}
          </Block>
        )}
        {reviewing && (
          <Block label="Items">
            <BlockHead
              title={`Items (${unitsText(review.units)})`}
              change={
                onEditCart
                  ? { label: 'Change the items in your cart', onPress: onEditCart, disabled: busy }
                  : undefined
              }
            />
            {review.lines.map((l, i) => {
              const model = modelText(l.product.model);
              return (
                <View key={l.id} style={[v.line, i === 0 && v.lineFirst]}>
                  <View style={v.thumb}>
                    {/* no label: the name below says it (read once) */}
                    <Photo id={l.product.photo?.id} glyph={CATEGORY_GLYPH[l.product.category]} />
                  </View>
                  <View style={[o.grow, v.lineBody]}>
                    <ClampedName style={v.lineName} lines={2}>
                      {l.product.name}
                    </ClampedName>
                    <Text style={o.sub}>
                      {l.product.brand}
                      {model ? ` · ${model}` : ''}
                    </Text>
                    {l.bundle && (
                      <Text style={o.sub}>
                        Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}
                      </Text>
                    )}
                    {l.priceWas && l.unitPriceInclGst && (
                      <Text style={v.was}>
                        The price changed from {rupees(l.priceWas)} since you added it.
                      </Text>
                    )}
                    <Text style={v.units}>
                      {unitsText(l.units)}
                      {l.unitPriceInclGst ? ` × ${rupees(l.unitPriceInclGst)}` : ''}
                    </Text>
                    {l.lineTotalInclGst && <PriceFig fig={rupees(l.lineTotalInclGst)} size={18} />}
                  </View>
                </View>
              );
            })}
          </Block>
        )}
        {!reviewing && (
          <Block label="Your note">
            <Text style={o.h2} accessibilityRole="header">
              Your note (optional)
            </Text>
            <Text style={v.label}>Remarks (if any)</Text>
            <TextInput
              value={remarks}
              onChangeText={onRemarks}
              multiline
              maxLength={REMARKS_MAX}
              editable={!busy}
              accessibilityLabel="Remarks (if any)"
              style={[v.input, v.area]}
            />
            <Text style={v.count}>
              {[...remarks].length} / {REMARKS_MAX}
            </Text>
            <Text style={v.label}>Your reference, such as your PO number</Text>
            <TextInput
              value={partnerRef}
              onChangeText={onRef}
              maxLength={30}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!busy}
              accessibilityLabel="Your reference"
              style={v.input}
            />
          </Block>
        )}
        {reviewing && hasNote && (
          <Block label="Your note">
            <BlockHead
              title="Your note"
              change={
                onChangeDelivery
                  ? {
                      label: 'Change your remarks and reference',
                      onPress: onChangeDelivery,
                      disabled: busy,
                    }
                  : undefined
              }
            />
            {remarks.trim() !== '' && (
              <>
                <Text style={v.factKey}>Remarks</Text>
                <Text style={v.factVal}>{remarks.trim()}</Text>
              </>
            )}
            {partnerRef.trim() !== '' && (
              <>
                <Text style={v.factKey}>Your reference</Text>
                <Text style={v.factVal}>{partnerRef.trim()}</Text>
              </>
            )}
          </Block>
        )}
        {reviewing && (
          <Block label="Order summary">
            <Text style={o.h2} accessibilityRole="header">
              Order summary
            </Text>
            <View style={v.totalRow}>
              <Text style={v.totalKey}>Total ({unitsText(review.units)})</Text>
              <PriceFig fig={rupees(review.totalInclGst)} size={22} />
            </View>
            <Text style={o.sub}>Incl. GST.</Text>
            {/* review P1 point 39: the taxable value and GST, when every line's rate is known */}
            {gst && <GstRows split={gst} />}
            <Text style={o.sub}>{FINAL_PRICE_TEXT}</Text>
            {/* review P1 point 48: what happens next, before the dealer sends */}
            <Text style={v.next}>{NEXT_STEP_TEXT}</Text>
          </Block>
        )}
        {/* room for the bar, so the last block scrolls clear of it */}
        <View style={{ height: keyboardOpen ? 0 : barHeight }} />
      </EdgeScroll>
      {/* the total and the one yellow button, always in reach (same as Add to cart) */}
      <View
        style={[v.bar, edgePad(v.bar), keyboardOpen && v.barAway]}
        onLayout={(e) => onBarLayout?.(Math.ceil(e.nativeEvent.layout.height))}
      >
        {error !== '' && (
          <Text style={[o.error, v.barMsg]} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {offline && reviewing && <Text style={[o.error, v.barMsg]}>{PLACE_ORDER_OFFLINE}</Text>}
        {/* Ruling 494 (the Amazon way): the total at the left, the button at the right, on every width */}
        <View style={v.barRow}>
          <View
            style={v.barFig}
            accessible
            accessibilityLabel={`Order total ${rupees(review.totalInclGst)} incl. GST`}
          >
            <Text style={v.barKey}>Order total</Text>
            <PriceFig fig={rupees(review.totalInclGst)} size={20} />
            <Text style={v.barKey}>incl. GST</Text>
          </View>
          <View style={v.barBtn}>
            {reviewing ? (
              <Btn
                label={busy ? 'Please wait…' : 'Send order request'}
                tone="gold"
                busy={busy}
                disabled={sendOff}
                onPress={onSend}
              />
            ) : (
              <Btn
                label="Continue"
                tone="gold"
                busy={busy}
                disabled={!pickup && shipToId === null}
                onPress={() => onContinue?.()}
              />
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

/** Sent: the order's reference and where to follow it. */
export function SentView({
  orderRef,
  onOrder,
  onShop,
}: {
  orderRef: string;
  onOrder: () => void;
  onShop: () => void;
}) {
  return (
    <>
      <Band style={[o.head, v.sentHead]}>
        {/* Ruling 553: a rare moment, so it lands: the tick, then the words in order */}
        <PopIn>
          <View style={v.tick}>
            <Icon name="check" size={30} color={t.green700} />
          </View>
        </PopIn>
        <Enter index={1} style={v.sentLine}>
          <Text style={o.title} accessibilityRole="header">
            Order request sent
          </Text>
          <Text style={v.ref}>{orderRef}</Text>
        </Enter>
        <Enter index={2} style={v.sentLine}>
          <Text style={[o.body, v.center]}>
            GroNext has your order request. GroNext team will confirm it, and you can follow it in
            Your orders.
          </Text>
          <Text style={[o.sub, v.center]}>{ORDER_STATUS_DELAY_NOTE}</Text>
        </Enter>
      </Band>
      <Block>
        <Enter index={3} style={v.sentBtns}>
          <Btn label="View order" onPress={onOrder} />
          <Btn label="Back to Shop" tone="plain" onPress={onShop} />
        </Enter>
      </Block>
    </>
  );
}

/** The stateful review: reads the ship-to and the review, then sends (no code: owner 23-11-2026). */
export function ReviewScreen({
  backLabel,
  onBack,
  onSent,
}: {
  backLabel: string;
  onBack: () => void;
  onSent: (o: OrderDetail) => void;
}) {
  const readable = useReadable();
  // F6: no update restart while the review is open (Ruling 542 amended)
  useEffect(() => holdOrdering(), []);
  const [shipTos, setShipTos] = useState<ShipTo[]>([]);
  const [shipToId, setShipToId] = useState<string | null>(null);
  const [review, setReview] = useState<OrderReview | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [remarks, setRemarks] = useState('');
  const [partnerRef, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** F5: the last send whose answer never came (its details and hash), or null. */
  const unsure = useRef<{ key: string; hash: string } | null>(null);
  const { offline } = useOfflineStatus();
  const [barHeight, setBarHeight] = useState(96);
  const [stage, setStage] = useState<'delivery' | 'review'>('delivery');
  const [addrOpen, setAddrOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // Ruling 446 (review): the bar steps aside while the keyboard is up
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardOpen(true),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const gst = useGstSplit(review?.lines ?? [], review?.totalInclGst ?? '0.00');
  // One firm at a time on the phone: a firm switch or sign-out clears the draft (session.tsx).
  const firmId = 'app';
  // Ruling 402: the delivery choice is part of the order draft (memory, per firm).
  const [draft, setDraftState] = useState<DeliveryDraft>(() => deliveryDraft.get(firmId));
  const [options, setOptions] = useState<PickupOptions | null>(null);
  const [optionsError, setOptionsError] = useState(false);
  const setDraft = (d: DeliveryDraft) => {
    const fitted = options ? fitDraft(d, options) : d;
    deliveryDraft.set(firmId, fitted);
    setDraftState(fitted);
    setError('');
  };

  useEffect(() => {
    if (draft.fulfilment !== 'pickup' || options !== null) return;
    let live = true;
    void (async () => {
      try {
        const o = await orderingApi.pickupOptions();
        if (!live) return;
        setOptions(o);
        setOptionsError(false);
        const fitted = fitDraft(draft, o);
        deliveryDraft.set(firmId, fitted);
        setDraftState(fitted);
      } catch {
        if (live) setOptionsError(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [draft, options, firmId]);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const items = await orderingApi.shipTo();
        const first = items.find((a) => a.isDefault) ?? items[0];
        if (!live) return;
        setShipTos(items);
        setShipToId(first?.id ?? null);
        if (first) setReview(await orderingApi.review({ shipToId: first.id }));
        if (live) setState('ok');
      } catch (err) {
        if (!live) return;
        setError(errorText(err));
        setState('error');
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const pickShipTo = async (id: string) => {
    setShipToId(id);
    setError('');
    try {
      setReview(await orderingApi.review({ shipToId: id }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** The body as the partner left it; null with the words when it cannot go. */
  const bodyNow = (): OrderReviewBody | string => {
    const how = draft.fulfilment === 'pickup' ? draftBody(draft) : null;
    if (how !== null && !how.ok) return orderErrorText(how.code);
    if (how === null && shipToId === null) return 'Choose a delivery address.';
    const rm = cleanRemarks(remarks);
    if (remarksProblem(rm)) return `Please keep remarks under ${REMARKS_MAX} characters.`;
    const ref = cleanPartnerRef(partnerRef);
    if (ref !== null && !PARTNER_REF_RE.test(ref))
      return 'Your reference can use letters, numbers, spaces and / . _ - (up to 30).';
    return {
      ...(how !== null && how.ok ? how.body : { shipToId: shipToId ?? '' }),
      ...(rm !== '' ? { remarks: rm } : {}),
      ...(ref !== null ? { partnerRef: ref } : {}),
    };
  };

  const submit = async (b: OrderReviewBody, hash: string) => {
    try {
      const sent = await orderingApi.submit({ ...b, payloadHash: hash });
      unsure.current = null;
      // Ruling 396: the cart is empty now; the orders, notifications and home re-read.
      queryCache.invalidate(...INVALIDATES.orderPlaced);
      deliveryDraft.clear(firmId);
      success();
      onSent(sent);
    } catch (err) {
      if (outcomeUnknown(err)) {
        // Deep review F5: the order may be placed (the answer was lost, or could not be read).
        // Keep its hash: Send again with the same details is the same order for the API, which
        // answers the stored order instead of a second one. Re-read Your orders and the cart.
        unsure.current = { key: JSON.stringify(b), hash };
        queryCache.invalidate(...INVALIDATES.orderPlaced);
        warning();
        setError(ORDER_MAYBE_SENT);
        return;
      }
      if (errorCode(err) === 'cart_changed') {
        // The cart or a price changed: read the review again and start from it.
        try {
          setReview(await orderingApi.review(b));
        } catch {
          /* the message below says what to do */
        }
      }
      warning();
      setError(errorText(err));
    }
  };

  const onSend = async () => {
    // Ruling 396: never queued: offline, nothing is sent now or later.
    if (busy || offline) return;
    const b = bodyNow();
    if (typeof b === 'string') {
      warning();
      setError(b);
      return;
    }
    setBusy(true);
    setError('');
    try {
      // F5: a send whose answer never came goes again with the same hash (no new review: the
      // server's cart may be empty because the order went through).
      const last = unsure.current;
      if (last !== null && last.key === JSON.stringify(b)) {
        await submit(b, last.hash);
        return;
      }
      const fresh = await orderingApi.review(b);
      setReview(fresh);
      await submit(b, fresh.payloadHash);
    } catch (err) {
      warning();
      // After an unconfirmed send an empty cart means the order most likely went through.
      setError(
        unsure.current !== null && errorCode(err) === 'cart_empty'
          ? ORDER_MAYBE_SENT
          : errorText(err),
      );
    } finally {
      setBusy(false);
    }
  };

  // Design I3: iOS speaks neither live regions nor role "alert" on its own
  useEffect(() => {
    if (error && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(error);
  }, [error]);

  /** Continue: the same checks as sending, then the review (nothing is sent yet). */
  const onContinue = () => {
    if (busy) return;
    const b = bodyNow();
    if (typeof b === 'string') {
      warning();
      setError(b);
      return;
    }
    setError('');
    setStage('review');
  };

  const back =
    stage === 'review' ? (
      <BackRow join label="Delivery" onPress={() => setStage('delivery')} />
    ) : (
      <BackRow join label={backLabel} onPress={onBack} />
    );
  if (state === 'ok' && review)
    return (
      <ReviewView
        top={back}
        review={review}
        shipTos={shipTos}
        shipToId={shipToId}
        onShipTo={(id) => void pickShipTo(id)}
        remarks={remarks}
        onRemarks={setRemarks}
        partnerRef={partnerRef}
        onRef={setRef}
        busy={busy}
        error={error}
        onSend={() => void onSend()}
        offline={offline}
        how={{ draft, onDraft: setDraft, options, optionsError, now: Date.now() }}
        gst={gst}
        onEditCart={onBack}
        barHeight={barHeight}
        onBarLayout={setBarHeight}
        keyboardOpen={keyboardOpen}
        stage={stage}
        onContinue={onContinue}
        onChangeDelivery={() => setStage('delivery')}
        addrOpen={addrOpen}
        onAddrOpen={setAddrOpen}
      />
    );
  return (
    <EdgeScroll
      style={o.scroll}
      contentContainerStyle={readable(o.gap)}
      keyboardShouldPersistTaps="handled"
    >
      {back}
      {/* native feel: placeholder rows while the order is read, not a line of words */}
      {state === 'loading' && <SkeletonListRows rows={3} />}
      {state === 'error' && (
        <Block>
          <Text style={o.error}>{error}</Text>
        </Block>
      )}
      {state === 'ok' && shipTos.length === 0 && (
        <Block>
          <Text style={o.body}>
            Your GroNext account has no delivery address yet. Please contact GroNext team.
          </Text>
        </Block>
      )}
    </EdgeScroll>
  );
}

const v = StyleSheet.create({
  screen: { flex: 1 },
  blockHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 4,
  },
  blockTitle: { flexShrink: 1, marginBottom: 0 },
  change: { minHeight: TARGET, justifyContent: 'center', paddingHorizontal: 4 },
  changeText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.link },
  lineFirst: { borderTopWidth: 0 },
  fact: { marginTop: 8, gap: 2 },
  factKey: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  factVal: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: t.ink900 },
  thumb: { width: 64, height: 64, borderRadius: 8, overflow: 'hidden' },
  lineBody: { gap: 3 },
  units: {
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
    fontVariant: ['tabular-nums'],
  },
  was: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: r.tile,
    overflow: 'hidden',
    // home-hero redesign (owner 11-12-2026): no tinted note; a medium ink line
    fontFamily: fontFamily.medium,
    fontSize: 13,
    color: t.ink700,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  totalKey: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  barAway: { display: 'none' },
  // Ruling 446: the bar at the foot of the screen (a plain absolutely placed View, Ruling 424)
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: t.line300,
    backgroundColor: t.surface,
  },
  barMsg: { fontSize: 13, lineHeight: 18 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  barFig: { flexShrink: 1, minWidth: 0 },
  barKey: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  barBtn: { flex: 1, maxWidth: 220, marginLeft: 'auto' },
  next: {
    marginTop: 10,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
  },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 6 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepN: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: t.line300,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.surface,
  },
  /* owner 27-11: the step marker in ink, never yellow (colour is for buttons and meaning) */
  stepOn: { borderColor: t.btnText, backgroundColor: t.btnText },
  stepDone: { borderColor: t.ink500 },
  stepNText: { fontFamily: fontFamily.semibold, fontSize: 12, color: t.ink900 },
  stepNTextOn: { color: t.surface },
  stepText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  stepTextOn: { fontFamily: fontFamily.semibold, color: t.ink900 },
  picker: { gap: 4, marginBottom: 8 },
  addr: { alignItems: 'flex-start' },
  addrMark: { paddingTop: 1 },
  addrBody: { gap: 4 },
  addrHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  addrName: { fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 20, color: t.btnText },
  addrLines: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  /* "Default": quiet grey words, as Amazon's "Default address" (never a coloured badge) */
  tag: {
    color: t.ink600,
    fontFamily: fontFamily.regular,
    fontSize: 13,
  },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  lineName: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  label: {
    marginTop: 8,
    marginBottom: 6,
    fontFamily: fontFamily.medium,
    fontSize: 14,
    color: t.ink700,
  },
  input: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    backgroundColor: t.surface,
  },
  area: { minHeight: 88, paddingTop: 10, textAlignVertical: 'top' },
  count: {
    alignSelf: 'flex-end',
    marginTop: 4,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: t.ink600,
  },
  // home-hero redesign: the booked pickup is plain lines under a hairline (no grey box inside the card)
  booked: {
    marginTop: 10,
    paddingTop: 10,
    gap: 2,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  sentHead: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  tick: {
    width: 56,
    height: 56,
    borderRadius: 28,
    // home-hero redesign: no tinted circle behind the tick
    alignItems: 'center',
    justifyContent: 'center',
  },
  ref: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    letterSpacing: 1,
    color: t.ink900,
    // Ruling 422 (e): no tabular figures on text with hyphens (Inter's is digit-wide)
  },
  center: { textAlign: 'center' },
  sentBtns: { gap: 10 },
  sentLine: { alignItems: 'center', gap: 8 },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
});
