import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  INVALIDATES,
  ORDER_STATUS_DELAY_NOTE,
  PLACE_ORDER_OFFLINE,
  REMARKS_MAX,
  addOnLabel,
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
import { BackRow, ClampedName } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { queryCache } from '../offline/cache';
import { DeliveryChoiceView, PickupBlockText, RadioMark, optStyles } from './Delivery';
import { useOfflineStatus } from '../offline/useOffline';
import { success, warning } from '../haptics';
import { errorCode, errorText, orderingApi } from './api';
import { unitsText } from './model';
import { Block, Btn, Row, o } from './ui';
import { GstRows, useGstSplit, type GstSplit } from './gst';

/** The ship-to picker: the firm's SAP addresses only (Ruling 247). */
export function ShipToPicker({
  items,
  value,
  onPick,
  disabled,
}: {
  items: readonly ShipTo[];
  value: string | null;
  onPick: (id: string) => void;
  disabled: boolean;
}) {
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
            onPress={() => onPick(a.id)}
            style={[optStyles.opt, v.addr, on && optStyles.optOn]}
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
export const NEXT_STEP_TEXT =
  'Your salesperson confirms the order. You will see each step in Orders.';

/**
 * Review P1 (P0 point 46's leftover): the phone's checkout marker. Its real steps are the cart
 * (done), this one screen for delivery and review, and the order sent; it never claims a separate
 * review step it does not have.
 */
export const PHONE_CHECKOUT_STEPS = ['Cart', 'Delivery and review', 'Sent'] as const;

export function CheckoutSteps() {
  return (
    <View style={v.steps} accessibilityLabel="Step 2 of 3: Delivery and review">
      {PHONE_CHECKOUT_STEPS.map((label, i) => (
        <View key={label} style={v.step}>
          <View style={[v.stepN, i === 1 && v.stepOn, i === 0 && v.stepDone]}>
            <Text style={v.stepNText}>{i + 1}</Text>
          </View>
          <Text style={[v.stepText, i === 1 && v.stepTextOn]}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Review & submit, hook-free (Rulings 247-253). */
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
}: {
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
}) {
  const pickup = how?.draft.fulfilment === 'pickup';
  const addresses = (
    <>
      <ShipToPicker items={shipTos} value={shipToId} onPick={onShipTo} disabled={busy} />
      <Text style={o.sub}>
        Addresses come from your GroNext account. To add one, call your GroNext team.
      </Text>
    </>
  );
  return (
    <>
      <View style={o.head}>
        {/* review P0 point 46: the phone does both steps on one screen */}
        <Text style={o.title} accessibilityRole="header">
          Delivery and review
        </Text>
        {/* review P1 (P0 leftover a): the phone's real steps, this screen being the second */}
        <CheckoutSteps />
        <Text style={o.sub}>
          {unitsText(review.units)} · {review.lines.length}{' '}
          {review.lines.length === 1 ? 'product' : 'products'}
        </Text>
      </View>
      {how ? (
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
          {pickup && how.options && bookedView(how.draft, how.options) && (
            <View style={v.booked} accessibilityLabel="Your pickup">
              <PickupBlockText p={bookedView(how.draft, how.options)!} />
            </View>
          )}
        </Block>
      ) : (
        <Block label="Deliver to">
          <Text style={o.h2} accessibilityRole="header">
            Deliver to
          </Text>
          {addresses}
        </Block>
      )}
      <Block label="Products">
        <Text style={o.h2} accessibilityRole="header">
          Products
        </Text>
        {review.lines.map((l) => (
          <View key={l.id} style={v.line}>
            <View style={o.grow}>
              <ClampedName style={v.lineName} lines={2}>
                {l.product.name}
              </ClampedName>
              {l.bundle && (
                <Text style={o.sub}>Bundle with {l.bundle.addOns.map(addOnLabel).join(', ')}</Text>
              )}
              <Text style={o.sub}>
                {unitsText(l.units)}
                {l.unitPriceInclGst ? ` × ${rupees(l.unitPriceInclGst)}` : ''}
              </Text>
            </View>
            {l.lineTotalInclGst && <Text style={o.rowVal}>{rupees(l.lineTotalInclGst)}</Text>}
          </View>
        ))}
      </Block>
      <Block label="Your note">
        <Text style={o.h2} accessibilityRole="header">
          Your note
        </Text>
        <Text style={v.label}>Remarks for your salesperson (optional)</Text>
        <TextInput
          value={remarks}
          onChangeText={onRemarks}
          multiline
          maxLength={REMARKS_MAX}
          editable={!busy}
          accessibilityLabel="Remarks for your salesperson"
          style={[v.input, v.area]}
        />
        <Text style={v.count}>
          {[...remarks].length} / {REMARKS_MAX}
        </Text>
        <Text style={v.label}>Your reference, such as your PO number (optional)</Text>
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
      <Block label="Order total">
        <Row k="Order total (incl. GST)" v={rupees(review.totalInclGst)} strong />
        {/* review P1 point 39: the taxable value and GST, when every line's rate is known */}
        {gst && <GstRows split={gst} />}
        {error !== '' && (
          <Text style={o.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {/* review P1 point 48: what happens next, before the dealer sends */}
        <Text style={v.next}>{NEXT_STEP_TEXT}</Text>
        <View style={v.cta}>
          {/* the one orange button: the final step of an order (the button rule) */}
          <Btn
            label={busy ? 'Please wait…' : 'Send order request'}
            tone="amber"
            busy={busy}
            disabled={(!pickup && shipToId === null) || offline}
            onPress={onSend}
          />
        </View>
        {offline && <Text style={o.error}>{PLACE_ORDER_OFFLINE}</Text>}
      </Block>
    </>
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
      <View style={[o.head, v.sentHead]}>
        <View style={v.tick}>
          <Icon name="check" size={30} color={t.green700} />
        </View>
        <Text style={o.title} accessibilityRole="header">
          Order request sent
        </Text>
        <Text style={v.ref}>{orderRef}</Text>
        <Text style={[o.body, v.center]}>
          GroNext has your order request. Your salesperson will confirm it, and you can follow it in
          Your orders.
        </Text>
        <Text style={[o.sub, v.center]}>{ORDER_STATUS_DELAY_NOTE}</Text>
      </View>
      <Block>
        <View style={v.sentBtns}>
          <Btn label="View order" onPress={onOrder} />
          <Btn label="Back to Shop" tone="plain" onPress={onShop} />
        </View>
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
  const [shipTos, setShipTos] = useState<ShipTo[]>([]);
  const [shipToId, setShipToId] = useState<string | null>(null);
  const [review, setReview] = useState<OrderReview | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [remarks, setRemarks] = useState('');
  const [partnerRef, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { offline } = useOfflineStatus();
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
      // Ruling 396: the cart is empty now; the orders, notifications and home re-read.
      queryCache.invalidate(...INVALIDATES.orderPlaced);
      deliveryDraft.clear(firmId);
      success();
      onSent(sent);
    } catch (err) {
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
      const fresh = await orderingApi.review(b);
      setReview(fresh);
      await submit(b, fresh.payloadHash);
    } catch (err) {
      warning();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={o.scroll} contentContainerStyle={o.gap} keyboardShouldPersistTaps="handled">
      <BackRow label={backLabel} onPress={onBack} />
      {state === 'loading' && <Text style={v.notice}>Getting your order ready…</Text>}
      {state === 'error' && (
        <Block>
          <Text style={o.error}>{error}</Text>
        </Block>
      )}
      {state === 'ok' && shipTos.length === 0 && (
        <Block>
          <Text style={o.body}>
            Your GroNext account has no delivery address yet. Please call your GroNext team.
          </Text>
        </Block>
      )}
      {state === 'ok' && review && (
        <ReviewView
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
        />
      )}
    </ScrollView>
  );
}

const v = StyleSheet.create({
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
  stepOn: { borderColor: t.btnBuy, backgroundColor: t.btnPrimary },
  stepDone: { backgroundColor: t.noteBg },
  stepNText: { fontFamily: fontFamily.semibold, fontSize: 12, color: t.ink900 },
  stepText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  stepTextOn: { fontFamily: fontFamily.semibold, color: t.ink900 },
  picker: { gap: 8, marginBottom: 8 },
  addr: { alignItems: 'flex-start' },
  addrMark: { paddingTop: 1 },
  addrBody: { gap: 4 },
  addrHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  addrName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.btnText },
  addrLines: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: t.amber100,
    color: t.amber800,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
  },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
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
  cta: { marginTop: 14, marginBottom: 8 },
  booked: {
    marginTop: 10,
    padding: 12,
    gap: 2,
    borderRadius: r.tile,
    backgroundColor: t.noteBg,
  },
  sentHead: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  tick: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: t.green50,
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
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
});
