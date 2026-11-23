import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  CONFIRM_RESEND_SECONDS,
  ORDER_STATUS_DELAY_NOTE,
  REMARKS_MAX,
  addOnLabel,
  cleanPartnerRef,
  cleanRemarks,
  confirmReasonText,
  remarksProblem,
  rupees,
  shipToLabel,
  PARTNER_REF_RE,
  type ConfirmCodeResponse,
  type OrderDetail,
  type OrderReview,
  type OrderReviewBody,
  type ShipTo,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { BackRow } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { errorCode, errorText, orderingApi } from './api';
import { cleanCode, resendLeft, unitsText, type ReviewStep } from './model';
import { Block, Btn, Row, o } from './ui';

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
    <View accessibilityLabel="Deliver to" style={v.picker}>
      {items.map((a) => {
        const on = a.id === value;
        return (
          <Pressable
            key={a.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
            disabled={disabled}
            onPress={() => onPick(a.id)}
            style={[v.addr, on && v.addrOn]}
          >
            <View style={[v.radio, on && v.radioOn]}>{on && <View style={v.dot} />}</View>
            <View style={o.grow}>
              <Text style={v.addrName}>
                {shipToLabel(a.name)}
                {a.isDefault ? '  ·  Default' : ''}
              </Text>
              {a.lines.map((l, i) => (
                <Text key={i} style={o.sub}>
                  {l}
                </Text>
              ))}
            </View>
          </Pressable>
        );
      })}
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
}) {
  return (
    <>
      <View style={o.head}>
        <Text style={o.title} accessibilityRole="header">
          Review your order
        </Text>
        <Text style={o.sub}>
          {unitsText(review.units)} · {review.lines.length}{' '}
          {review.lines.length === 1 ? 'product' : 'products'}
        </Text>
      </View>
      <Block label="Deliver to">
        <Text style={o.h2} accessibilityRole="header">
          Deliver to
        </Text>
        <ShipToPicker items={shipTos} value={shipToId} onPick={onShipTo} disabled={busy} />
        <Text style={o.sub}>
          Addresses come from your GroNext account. To add one, call your GroNext team.
        </Text>
      </Block>
      <Block label="Products">
        <Text style={o.h2} accessibilityRole="header">
          Products
        </Text>
        {review.lines.map((l) => (
          <View key={l.id} style={v.line}>
            <View style={o.grow}>
              <Text style={v.lineName} numberOfLines={2}>
                {l.product.name}
              </Text>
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
        <Text style={o.sub}>
          Indicative · invoice price is final. Your salesperson confirms the order and the invoice.
        </Text>
        {review.confirmNeeded && (
          <View style={v.otpNote}>
            <Icon name="devices" size={18} color={t.ink700} />
            <Text style={[o.sub, o.grow]}>
              {confirmReasonText(review.confirmReason ?? 'order_value', review.confirmAbove)}
            </Text>
          </View>
        )}
        {error !== '' && (
          <Text style={o.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={v.cta}>
          <Btn
            label={busy ? 'Please wait…' : review.confirmNeeded ? 'Continue' : 'Send order request'}
            busy={busy}
            disabled={shipToId === null}
            onPress={onSend}
          />
        </View>
      </Block>
    </>
  );
}

/** The WhatsApp code step, hook-free (Ruling 250). */
export function ConfirmView({
  sentTo,
  total,
  code,
  onCode,
  left,
  onResend,
  busy,
  error,
  onSend,
}: {
  sentTo: string;
  total: string;
  code: string;
  onCode: (s: string) => void;
  left: number;
  onResend: () => void;
  busy: boolean;
  error: string;
  onSend: () => void;
}) {
  return (
    <>
      <View style={o.head}>
        <Text style={o.title} accessibilityRole="header">
          Confirm your order
        </Text>
        <Text style={o.sub}>Order total {rupees(total)} incl. GST</Text>
      </View>
      <Block label="Enter the code">
        <Text style={o.body}>We sent a 6-digit code on WhatsApp to {sentTo}.</Text>
        <TextInput
          value={code}
          onChangeText={(s) => onCode(cleanCode(s))}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          maxLength={6}
          editable={!busy}
          accessibilityLabel="6-digit code"
          style={[v.input, v.code]}
        />
        {error !== '' && (
          <Text style={o.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={v.cta}>
          <Btn
            label={busy ? 'Sending…' : 'Send order request'}
            busy={busy}
            disabled={code.length !== 6}
            onPress={onSend}
          />
        </View>
        {left > 0 ? (
          <Text style={o.sub}>You can ask for a new code in {left} s.</Text>
        ) : (
          <Pressable accessibilityRole="button" onPress={onResend} disabled={busy} hitSlop={6}>
            <Text style={o.link}>Send a new code</Text>
          </Pressable>
        )}
        <Text style={o.sub}>Never share this code. GroNext never asks for it on a call.</Text>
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

/** The stateful review: reads the ship-to and the review, asks for the code, sends. */
export function ReviewScreen({
  backLabel,
  onBack,
  onStep,
  onSent,
}: {
  backLabel: string;
  onBack: () => void;
  onStep: (s: ReviewStep) => void;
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
  const [step, setStepState] = useState<ReviewStep>('review');
  const [sent, setSent] = useState<{ at: number; data: ConfirmCodeResponse['data'] } | null>(null);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(Date.now());
  const body = useRef<OrderReviewBody | null>(null);

  const setStep = (s: ReviewStep) => {
    setStepState(s);
    onStep(s);
  };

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

  useEffect(() => {
    if (step !== 'confirm') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step]);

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
    if (shipToId === null) return 'Choose a delivery address.';
    const rm = cleanRemarks(remarks);
    if (remarksProblem(rm)) return `Please keep remarks under ${REMARKS_MAX} characters.`;
    const ref = cleanPartnerRef(partnerRef);
    if (ref !== null && !PARTNER_REF_RE.test(ref))
      return 'Your reference can use letters, numbers, spaces and / . _ - (up to 30).';
    return {
      shipToId,
      ...(rm !== '' ? { remarks: rm } : {}),
      ...(ref !== null ? { partnerRef: ref } : {}),
    };
  };

  const submit = async (b: OrderReviewBody, hash: string, withCode?: string) => {
    try {
      const order = await orderingApi.submit({
        ...b,
        payloadHash: hash,
        ...(withCode ? { code: withCode } : {}),
      });
      onSent(order);
    } catch (err) {
      const c = errorCode(err);
      if (c === 'cart_changed') {
        // The cart or a price changed: read the review again and start from it.
        setStep('review');
        setCode('');
        try {
          setReview(await orderingApi.review(b));
        } catch {
          /* the message below says what to do */
        }
      }
      if (c === 'confirm_expired') setSent((x) => (x ? { ...x, at: 0 } : x));
      setError(errorText(err));
    }
  };

  const askCode = async (hash: string) => {
    const data = await orderingApi.confirmCode(hash);
    setSent({ at: Date.now(), data });
    setNow(Date.now());
  };

  const onSend = async () => {
    if (busy) return;
    const b = bodyNow();
    if (typeof b === 'string') {
      setError(b);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const fresh = await orderingApi.review(b);
      setReview(fresh);
      body.current = b;
      if (fresh.confirmNeeded) {
        await askCode(fresh.payloadHash);
        setCode('');
        setStep('confirm');
      } else await submit(b, fresh.payloadHash);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const onConfirm = async () => {
    if (busy || !review || !body.current) return;
    setBusy(true);
    setError('');
    await submit(body.current, review.payloadHash, code);
    setBusy(false);
  };

  const onResend = async () => {
    if (busy || !review) return;
    setBusy(true);
    setError('');
    try {
      await askCode(review.payloadHash);
      setCode('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    if (step === 'confirm') {
      setStep('review');
      setError('');
    } else onBack();
  };

  return (
    <ScrollView style={o.scroll} contentContainerStyle={o.gap} keyboardShouldPersistTaps="handled">
      <BackRow label={step === 'confirm' ? 'Review' : backLabel} onPress={back} />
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
      {state === 'ok' && review && step === 'review' && (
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
        />
      )}
      {state === 'ok' && review && step === 'confirm' && sent && (
        <ConfirmView
          sentTo={sent.data.sentTo}
          total={review.totalInclGst}
          code={code}
          onCode={setCode}
          left={
            sent.at === 0
              ? 0
              : resendLeft(sent.at, now, sent.data.resendAfterSeconds || CONFIRM_RESEND_SECONDS)
          }
          onResend={() => void onResend()}
          busy={busy}
          error={error}
          onSend={() => void onConfirm()}
        />
      )}
    </ScrollView>
  );
}

const v = StyleSheet.create({
  picker: { gap: 8, marginBottom: 8 },
  addr: {
    flexDirection: 'row',
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
  },
  addrOn: { borderColor: t.amber500, backgroundColor: t.amber100 },
  radio: {
    width: 20,
    height: 20,
    marginTop: 1,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: t.ink500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: t.ink900 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: t.ink900 },
  addrName: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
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
  code: {
    marginTop: 14,
    letterSpacing: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 24,
    textAlign: 'center',
  },
  otpNote: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    padding: 10,
    borderRadius: r.tile,
    backgroundColor: t.noteBg,
  },
  cta: { marginTop: 14, marginBottom: 8 },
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
    fontVariant: ['tabular-nums'],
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
