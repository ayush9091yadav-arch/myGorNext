import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useReadable } from '../ui/Readable';
import { PaneWidthContext } from '../ui/PaneWidth';
import { listDetailSplit, listDetailWidths, paneTotal } from '../ui/panes';
import { EdgeInsetContext, useWindow } from '../ui/useLayout';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  CHANGE_REQUEST_LABELS,
  LINE_OUTCOME_LABELS,
  ORDER_STATE_NOTES,
  ORDER_STATE_LABELS,
  ORDER_STATUS_DELAY_NOTE,
  orderStillMoving,
  buyAgainOnRow,
  orderBilled,
  orderTracker,
  REMARKS_MAX,
  addOnLabel,
  cleanRemarks,
  formatDmy,
  rupees,
  pickupLine,
  shipToLabel,
  DEFAULT_ORDER_PERIOD,
  filterOrders,
  pageOf,
  type ChangeRequestType,
  type OrderDetail,
  type OrderPeriod,
  type OrderTab,
  type OrderState,
  type OrderSummary,
  type OrderTone,
  type OrderTrackerStep,
  ORDER_STATE_TONE,
  statusEdge,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { istParts } from '../account/ui';
import { BackRow, ClampedName, Photo } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { card, pressedFx } from '../ui/ds';
import { errorText, orderingApi } from './api';
import { BuyAgainButton, runBuyAgain } from './BuyAgain';
import { OrderingContext } from './context';
import { byName, unitsText } from './model';
import { PickupBlockText } from './Delivery';
import { Block, Btn, Row, o } from './ui';
import { useUsageView } from '../usage';
import { OrderHelp } from './OrderHelp';
import { BuyAgainTab, OrderControls, OrderPager, OrderRails } from './OrdersExtras';
import { SkeletonListRows } from '../ui/Skeleton';
import { ErrorState } from '../ui/EmptyState';

const when = (iso: string): string => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

/** Ruling 452: the words' colour for each tone (the dot takes the status colour). */
const TONE_TEXT: Readonly<Record<OrderTone, string>> = {
  grey: t.ink700,
  amber: t.amber800,
  green: t.green700,
  billed: t.green700,
  red: t.red700,
};

/**
 * An order's state, Ruling 452 (owner 26-11, "looks like AI slop"; was a filled chip): a small
 * dot in the status colour (✓ once billed) and the words in the tone's colour. Pure.
 */
export function StatusText({ state }: { state: OrderState }) {
  const tone = ORDER_STATE_TONE[state];
  return (
    <View style={l.status} testID={`chip-${tone}`}>
      {tone === 'billed' ? (
        <Icon name="check" size={14} color={TONE_TEXT[tone]} />
      ) : (
        <View style={[l.dot, { backgroundColor: statusEdge(tone) }]} />
      )}
      <Text style={[l.statusText, { color: TONE_TEXT[tone] }]}>{ORDER_STATE_LABELS[state]}</Text>
    </View>
  );
}

/**
 * The orders list, hook-free: newest first, firm-wide, with who placed each (Ruling 255). Ruling
 * 452 (after Amazon's "Your Orders"; was a card per order with a coloured edge, Ruling 430): one
 * white list parted by hairlines. A row: the first product's photo when there is one, the
 * reference with the total on the right (tabular figures), the state as a dot and words with the
 * day, then who sent it, products and units; Buy again under the words.
 */
export function OrdersView({
  items,
  onOpen,
  buyAgain,
  controls,
  emptyText = 'No order requests yet.',
  hideList = false,
  selectedId,
}: {
  items: readonly OrderSummary[];
  onOpen: (id: string) => void;
  /** Ruling 406: each row's Buy again (only while ordering is on). */
  buyAgain?: (x: OrderSummary) => ReactNode;
  /** Owner 27-11 (Amazon's Your Orders): the tabs, search and period under the title. */
  controls?: ReactNode;
  /** What an empty list says (a search or a tab that matches nothing says so). */
  emptyText?: string;
  /** The Buy again tab shows products, not orders. */
  hideList?: boolean;
  /** Ruling 480: the order open in the detail pane (a wide window); its row is marked. */
  selectedId?: string | null;
}) {
  return (
    <>
      <Band style={o.head}>
        <Text style={[o.title, l.title]} accessibilityRole="header">
          Your orders
        </Text>
        <Text style={o.sub}>Order requests of your store from the last 180 days</Text>
      </Band>
      {controls}
      {hideList ? null : items.length === 0 ? (
        <Block>
          <Text style={o.body}>{emptyText}</Text>
        </Block>
      ) : (
        <Band style={l.list} accessibilityLabel="Your order requests">
          {items.map((x, i) => {
            // owner 27-11 ("looks empty"; Amazon's phone orders): the first product by name
            // with its photo, and how many more; an older API: the first photo and counts
            const first = x.preview?.[0];
            const shot = x.preview?.find((p) => p.photoId)?.photoId ?? x.photos[0]?.id;
            const photo = shot ? { id: shot } : undefined;
            const more = x.lineCount - 1;
            const by = byName(x.placedBy);
            return (
              <Band key={x.id} style={l.item}>
                {i > 0 && <View style={l.hair} />}
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={`Order ${x.ref}`}
                  accessibilityState={
                    selectedId === undefined ? undefined : { selected: selectedId === x.id }
                  }
                  onPress={() => onOpen(x.id)}
                  style={({ pressed }) => [l.card, (pressed || selectedId === x.id) && l.pressed]}
                >
                  {photo && (
                    <View style={l.photo}>
                      <Photo id={photo.id} />
                    </View>
                  )}
                  <View style={o.grow}>
                    <View style={l.stateRow}>
                      <StatusText state={x.state} />
                      <Text style={o.sub}>{istParts(x.createdAt).date}</Text>
                    </View>
                    {first ? (
                      <Text style={l.first} numberOfLines={2}>
                        {first.name}
                        {more > 0 && <Text style={o.sub}>{` +${more} more`}</Text>}
                      </Text>
                    ) : (
                      <Text style={o.sub}>
                        {`${by !== '' ? `By${by.slice(3)} · ` : ''}${x.lineCount} ${
                          x.lineCount === 1 ? 'product' : 'products'
                        } · ${unitsText(x.units)}`}
                      </Text>
                    )}
                    <View style={l.top}>
                      <Text style={[o.sub, l.refQuiet]} numberOfLines={1}>
                        {x.ref}
                      </Text>
                      <Text style={l.amount}>{rupees(x.totalInclGst)}</Text>
                    </View>
                  </View>
                  <Icon name="chevron" size={16} color={t.ink500} />
                </Pressable>
                {buyAgain && buyAgainOnRow(x.state) && (
                  <View style={[l.rowBuy, photo !== undefined && l.rowBuyIn]}>{buyAgain(x)}</View>
                )}
              </Band>
            );
          })}
        </Band>
      )}
    </>
  );
}

const STEP_SAID: Readonly<Record<OrderTrackerStep['status'], string>> = {
  done: 'done',
  part: 'in progress',
  todo: 'not yet',
  stop: '',
};

/**
 * The order's progress, top to bottom (Ruling 397): Received → Approved → Order confirmed →
 * Billed → Delivered. Done steps green with a check and their time, the step it is on amber with
 * its part-way word ("Being approved", "On hold", "Billed in part"), the ones to come grey;
 * a declined order ends red. Nothing under a step: which approval is pending is never shown.
 */
export function TrackerView({ steps }: { steps: readonly OrderTrackerStep[] }) {
  return (
    <>
      {steps.map((s, i) => {
        const red = s.status === 'stop' && s.label === ORDER_STATE_LABELS.declined;
        const nodeStyle =
          s.status === 'done'
            ? l.nodeDone
            : s.status === 'part'
              ? l.nodePart
              : s.status === 'stop'
                ? red
                  ? l.nodeRed
                  : l.nodeEnd
                : l.nodeTodo;
        return (
          <View
            key={s.key}
            style={l.step}
            testID={`step-${s.status}`}
            accessible
            accessibilityLabel={`${s.label}${STEP_SAID[s.status] ? `, ${STEP_SAID[s.status]}` : ''}${s.at ? `, ${when(s.at)}` : ''}`}
          >
            <View style={l.rail}>
              <View style={[l.node, nodeStyle]}>
                {s.status === 'done' && <Icon name="check" size={14} color={t.surface} />}
                {s.status === 'stop' && <Icon name="close" size={14} color={t.surface} />}
              </View>
              {i < steps.length - 1 && <View style={[l.bar, s.status === 'done' && l.barDone]} />}
            </View>
            <View style={l.stepBody}>
              <Text
                style={[
                  l.stepLabel,
                  s.status === 'part' && l.labelPart,
                  s.status === 'todo' && l.labelTodo,
                  red && l.labelRed,
                ]}
              >
                {s.label}
              </Text>
              {s.at && <Text style={o.sub}>{when(s.at)}</Text>}
            </View>
          </View>
        );
      })}
    </>
  );
}

/** One order, hook-free: state, past steps, lines, invoices, requests and Buy again. */
export function OrderView({
  d,
  onDocument,
  onRequest,
  onBuyAgain,
  busy,
  note,
  deliveries = false,
  onCart,
}: {
  d: OrderDetail;
  onDocument: (n: string) => void;
  onRequest: (type: ChangeRequestType) => void;
  onBuyAgain: () => void;
  busy: boolean;
  /**
   * What happened; Ruling 406: Buy again's summary ("4 items added · 1 no longer listed") with
   * `cart`, which adds "Go to cart".
   */
  note: { ok: boolean; text: string; cart?: boolean } | null;
  /** "Go to cart" after Buy again added something. */
  onCart?: () => void;
  /** Deliveries on: the tracker ends with Delivered. */
  deliveries?: boolean;
}) {
  const steps = orderTracker(d, deliveries);
  return (
    <>
      <Band style={o.head}>
        <Text style={[o.title, l.title]} accessibilityRole="header">
          Order {d.ref}
        </Text>
        <Text style={o.sub}>
          Placed {when(d.createdAt)}
          {byName(d.placedBy)}
          {d.partnerRef ? ` · Your reference ${d.partnerRef}` : ''}
        </Text>
        <View style={l.state}>
          <StatusText state={d.state} />
        </View>
        <Text style={o.body}>{ORDER_STATE_NOTES[d.state]}</Text>
        {d.pickup ? (
          <Text style={[o.sub, d.state === 'ready_for_pickup' && l.ready]}>
            {pickupLine(d.pickup)}
          </Text>
        ) : (
          d.shipTo && (
            <Text style={o.sub}>
              Delivery to: {[shipToLabel(d.shipTo.name), ...d.shipTo.lines].join(', ')}
            </Text>
          )
        )}
        {orderStillMoving(d.state) && <Text style={o.sub}>{ORDER_STATUS_DELAY_NOTE}</Text>}
      </Band>
      {steps.length > 0 && (
        <Block label="Progress">
          <Text style={o.h2} accessibilityRole="header">
            Progress
          </Text>
          <TrackerView steps={steps} />
        </Block>
      )}
      <Block label="Products">
        <Text style={o.h2} accessibilityRole="header">
          Products
        </Text>
        {d.lines.map((x) => {
          const said = LINE_OUTCOME_LABELS[x.outcome];
          return (
            <View key={x.lineNo} style={l.line}>
              <View style={o.grow}>
                <Text style={l.brand}>{x.brand}</Text>
                <ClampedName style={l.name} lines={2}>
                  {x.itemName}
                </ClampedName>
                {x.bundle && (
                  <Text style={o.sub}>
                    Bundle with {x.bundle.addOns.map(addOnLabel).join(', ')}
                  </Text>
                )}
                <Text style={o.sub}>
                  {unitsText(x.units)} × {rupees(x.unitPriceInclGst)}
                </Text>
                {said && (
                  <Text style={[l.outcome, x.outcome === 'declined' && l.declined]}>
                    {said}
                    {x.outcome === 'changed' && x.approvedUnits !== null
                      ? ` · ${unitsText(x.approvedUnits)}`
                      : ''}
                    {x.outcome === 'changed' && x.approvedUnitPriceInclGst
                      ? ` × ${rupees(x.approvedUnitPriceInclGst)}`
                      : ''}
                  </Text>
                )}
              </View>
              <Text style={o.rowVal}>{rupees(x.lineTotalInclGst)}</Text>
            </View>
          );
        })}
        <View style={l.total}>
          <Row k="Order total (incl. GST)" v={rupees(d.totalInclGst)} strong />
        </View>
      </Block>
      <Block label={d.pickup ? 'Self-pickup' : 'Deliver to'}>
        <Text style={o.h2} accessibilityRole="header">
          {d.pickup ? 'Self-pickup' : 'Deliver to'}
        </Text>
        {d.pickup ? (
          <PickupBlockText p={d.pickup} />
        ) : (
          d.shipTo && (
            <>
              <Text style={l.addrName}>{shipToLabel(d.shipTo.name)}</Text>
              {d.shipTo.lines.map((x, i) => (
                <Text key={i} style={o.sub}>
                  {x}
                </Text>
              ))}
            </>
          )
        )}
        {d.remarks && (
          <>
            <Text style={[o.h2, l.gapTop]}>Your remarks</Text>
            <Text style={o.body}>{d.remarks}</Text>
          </>
        )}
      </Block>
      {d.invoices.length > 0 && (
        <Block label="Invoices">
          <Text style={o.h2} accessibilityRole="header">
            Invoices
          </Text>
          {d.invoices.map((x) => (
            <Pressable
              key={x.number}
              accessibilityRole="link"
              onPress={() => onDocument(x.number)}
              style={({ pressed }) => [l.inv, pressed && pressedFx]}
            >
              <Text style={l.invText}>IN {x.number}</Text>
              <Text style={o.sub}>{formatDmy(x.date)}</Text>
              <Text style={l.link}>Open in Documents</Text>
            </Pressable>
          ))}
        </Block>
      )}
      {d.requests.length > 0 && (
        <Block label="Your requests">
          <Text style={o.h2} accessibilityRole="header">
            Your requests
          </Text>
          {d.requests.map((x) => (
            <Text key={x.id} style={o.body}>
              {CHANGE_REQUEST_LABELS[x.type]} · {when(x.createdAt)} ·{' '}
              {x.state === 'sent' ? 'With GroNext team' : x.state === 'done' ? 'Done' : 'Not done'}
            </Text>
          ))}
        </Block>
      )}
      <Block>
        {note && (
          <View style={l.noteRow}>
            <Text
              style={note.ok ? l.ok : o.error}
              accessibilityRole={note.ok ? undefined : 'alert'}
              accessibilityLiveRegion="polite"
            >
              {note.text}
            </Text>
            {note.ok && note.cart && onCart && (
              <Pressable
                accessibilityRole="link"
                onPress={onCart}
                style={({ pressed }) => [l.cartLink, pressed && pressedFx]}
                hitSlop={6}
              >
                <Text style={l.link}>Go to cart</Text>
              </Pressable>
            )}
          </View>
        )}
        <View style={l.btns}>
          {/* review P1 point 49: one white "Buy all again", once the order is billed */}
          {orderBilled(d.state) && (
            <Btn label="Buy all again" tone="plain" busy={busy} onPress={onBuyAgain} />
          )}
          {d.canRequest && (
            <>
              <Btn
                label="Request a change"
                tone="plain"
                disabled={busy}
                onPress={() => onRequest('change')}
              />
              <Btn
                label="Request to cancel"
                tone="plain"
                disabled={busy}
                onPress={() => onRequest('cancel')}
              />
            </>
          )}
        </View>
        {d.canRequest && (
          <Text style={o.sub}>A request goes to GroNext team, who will call you.</Text>
        )}
      </Block>
    </>
  );
}

/** The request form, hook-free (Ruling 257): cancel needs no text; a change says what. */
export function RequestView({
  type,
  text,
  onText,
  busy,
  error,
  onSend,
  onClose,
}: {
  type: ChangeRequestType;
  text: string;
  onText: (s: string) => void;
  busy: boolean;
  error: string;
  onSend: () => void;
  onClose: () => void;
}) {
  return (
    <Block label={type === 'cancel' ? 'Request to cancel' : 'Request a change'}>
      <Text style={o.h2} accessibilityRole="header">
        {type === 'cancel' ? 'Request to cancel' : 'Request a change'}
      </Text>
      <Text style={o.sub}>
        {type === 'cancel'
          ? 'GroNext team will cancel the order if it is not billed yet. A note is optional.'
          : 'Say what to change: products, units or the address.'}
      </Text>
      <TextInput
        value={text}
        onChangeText={onText}
        multiline
        maxLength={REMARKS_MAX}
        editable={!busy}
        accessibilityLabel={type === 'cancel' ? 'Note (optional)' : 'What to change'}
        style={l.area}
      />
      {error !== '' && (
        <Text style={o.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={l.btns}>
        <Btn label={busy ? 'Sending…' : 'Send request'} busy={busy} onPress={onSend} />
        <Btn label="Close" tone="plain" disabled={busy} onPress={onClose} />
      </View>
    </Block>
  );
}

export function OrdersScreen({
  backLabel,
  onBack,
  onOpen,
  onProduct,
  onShop,
  onDocument,
  deliveries = false,
}: {
  /** Absent when the screen is a tab (the Cart tab, Ruling 348): no back row. */
  backLabel?: string;
  onBack?: () => void;
  onOpen: (id: string) => void;
  /**
   * Ruling 480: given, an expanded window shows the open order beside the list (a tap selects it
   * instead of pushing a page); `onDocument` and `deliveries` are the order page's own.
   */
  onDocument?: (n: string) => void;
  deliveries?: boolean;
  /** Owner 27-11: the rails' products open their page (absent: no rails). */
  onProduct?: (productId: string) => void;
  onShop?: () => void;
}) {
  const readable = useReadable();
  const ordering = useContext(OrderingContext);
  const [items, setItems] = useState<OrderSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, setN] = useState(0);
  const [tab, setTab] = useState<OrderTab>('orders');
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<OrderPeriod>(DEFAULT_ORDER_PERIOD);
  const [page, setPage] = useState(1);
  // Ruling 480: the order shown in the detail pane. Kept here (not in the pane), so folding to a
  // phone-width window leaves the list as it was and unfolding brings the same order back.
  const win = useWindow();
  const total = paneTotal(win.width);
  const split = onDocument !== undefined && listDetailSplit(win.width);
  const widths = listDetailWidths(total);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFailed(false);
    orderingApi.orders().then(
      (x) => live && setItems(x),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [n]);
  const shown = items ? filterOrders(items, { tab, q: search, period }) : [];
  const paged = pageOf(shown, page);
  const empty =
    items && items.length === 0
      ? 'No order requests yet.'
      : search
        ? 'No orders match your search in this period.'
        : tab === 'not_confirmed'
          ? 'Every order in this period is confirmed.'
          : tab === 'cancelled'
            ? 'No cancelled orders in this period.'
            : 'No orders in this period.';
  // Ruling 489 (owner 02-12-2026): on a two-pane window the first order opens on the right, so
  // the detail pane is never an empty "Select an order"
  const selected = !split
    ? null
    : sel !== null && items?.some((x) => x.id === sel)
      ? sel
      : (items?.[0]?.id ?? null);
  return (
    <View style={[o.scroll, split && p.row]}>
      {/* Ruling 478: the list pane is not at the screen edge, so nothing in it reaches under the
          safe area; the detail pane (right) does */}
      <EdgeInsetContext.Provider value={split ? 0 : null}>
        <PaneWidthContext.Provider value={split ? widths.list : null}>
          <EdgeScroll
            style={
              split
                ? [o.scroll, p.listPane, { width: widths.list, flexBasis: widths.list }]
                : o.scroll
            }
            contentContainerStyle={readable(o.gap)}
            automaticallyAdjustKeyboardInsets
          >
            {backLabel !== undefined && onBack && (
              <BackRow join label={backLabel} onPress={onBack} />
            )}
            {!items && !failed && <SkeletonListRows rows={4} />}
            {/* review P1 point 64: the error block */}
            {failed && <ErrorState what="Your orders" onRetry={() => setN((x) => x + 1)} />}
            {items && (
              <OrdersView
                items={paged.items}
                onOpen={split ? setSel : onOpen}
                selectedId={split ? selected : undefined}
                emptyText={empty}
                hideList={tab === 'buy_again'}
                controls={
                  <OrderControls
                    tab={tab}
                    onTab={(k) => {
                      setTab(k);
                      setPage(1);
                    }}
                    search={search}
                    onSearch={(q) => {
                      setSearch(q);
                      setPage(1);
                      if (tab === 'buy_again') setTab('orders');
                    }}
                    period={period}
                    onPeriod={(p) => {
                      setPeriod(p);
                      setPage(1);
                    }}
                    count={tab === 'buy_again' ? undefined : shown.length}
                  />
                }
                buyAgain={
                  ordering
                    ? (x) => (
                        <BuyAgainButton
                          body={{ orderId: x.id }}
                          a11y={`Buy order ${x.ref} again`}
                          compact
                        />
                      )
                    : undefined
                }
              />
            )}
            {items && tab !== 'buy_again' && (
              <OrderPager page={paged.page} pages={paged.pages} onPage={setPage} />
            )}
            {items && tab === 'buy_again' && onProduct && <BuyAgainTab onProduct={onProduct} />}
            {items && onProduct && (
              <OrderRails orders={items} onProduct={onProduct} onShop={onShop} />
            )}
          </EdgeScroll>
        </PaneWidthContext.Provider>
      </EdgeInsetContext.Provider>
      {split && (
        <PaneWidthContext.Provider value={widths.detail}>
          <View style={[p.detailPane, { width: widths.detail }]} accessibilityLabel="Order">
            {selected !== null && onDocument ? (
              <OrderScreen
                key={selected}
                id={selected}
                onDocument={onDocument}
                deliveries={deliveries}
              />
            ) : (
              <View style={p.prompt}>
                <Text style={o.sub}>Select an order</Text>
              </View>
            )}
          </View>
        </PaneWidthContext.Provider>
      )}
    </View>
  );
}

export function OrderScreen({
  id,
  backLabel,
  onBack,
  onDocument,
  deliveries = false,
}: {
  id: string;
  /** Absent in the detail pane of a wide window (Ruling 480): no back row. */
  backLabel?: string;
  onBack?: () => void;
  onDocument: (n: string) => void;
  /** Deliveries on (Me features): the tracker ends with Delivered. */
  deliveries?: boolean;
}) {
  const readable = useReadable();
  const ordering = useContext(OrderingContext);
  const [d, setD] = useState<OrderDetail | null>(null);
  useUsageView('order_view', id);
  const [state, setState] = useState<'loading' | 'ok' | 'not_found' | 'error'>('loading');
  const [n, setN] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string; cart?: boolean } | null>(null);
  const [asking, setAsking] = useState<ChangeRequestType | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    orderingApi.order(id).then(
      (x) => {
        if (!live) return;
        setD(x.data);
        setState('ok');
      },
      (err: unknown) => {
        if (!live) return;
        const s = (err as { status?: number }).status;
        setState(s === 404 ? 'not_found' : 'error');
      },
    );
    return () => {
      live = false;
    };
  }, [id, n]);

  const buyAgain = async () => {
    if (busy || !ordering) return;
    setBusy(true);
    setNote(null);
    // Ruling 406: the summary and "Go to cart" (the cart no longer opens by itself).
    setNote({ ...(await runBuyAgain({ orderId: id }, ordering)), cart: true });
    setBusy(false);
  };

  const sendRequest = async () => {
    if (busy || !asking) return;
    const said = cleanRemarks(text);
    if (asking === 'change' && ([...said].length < 10 || [...said].length > REMARKS_MAX)) {
      setError('Please say what to change (10 to 300 characters).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await orderingApi.request(id, { type: asking, ...(said !== '' ? { text: said } : {}) });
      setAsking(null);
      setText('');
      setNote({ ok: true, text: 'Your request is with GroNext team.' });
      setN((x) => x + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <EdgeScroll
      style={o.scroll}
      contentContainerStyle={readable(o.gap)}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      {backLabel !== undefined && onBack && <BackRow join label={backLabel} onPress={onBack} />}
      {state === 'loading' && <SkeletonListRows rows={3} />}
      {state === 'not_found' && (
        <Text style={l.notice}>This order is not in your store’s orders.</Text>
      )}
      {/* review P1 point 64: the error block */}
      {state === 'error' && <ErrorState what="This order" onRetry={() => setN((x) => x + 1)} />}
      {state === 'ok' && d && (
        <OrderView
          d={d}
          onDocument={onDocument}
          onRequest={(type) => {
            setAsking(type);
            setError('');
          }}
          onBuyAgain={() => void buyAgain()}
          busy={busy}
          note={note}
          deliveries={deliveries}
          onCart={ordering ? () => ordering.open({ name: 'cart' }) : undefined}
        />
      )}
      {state === 'ok' && asking && (
        <RequestView
          type={asking}
          text={text}
          onText={setText}
          busy={busy}
          error={error}
          onSend={() => void sendRequest()}
          onClose={() => setAsking(null)}
        />
      )}
      {/* Ruling 405: help with an order GroNext received (Owner and Purchaser, like the order). */}
      {state === 'ok' && d && <OrderHelp orderId={d.id} canAsk={d.state !== 'not_sent'} />}
    </EdgeScroll>
  );
}

/** Ruling 480: the two panes. */
const p = StyleSheet.create({
  row: { flexDirection: 'row' },
  listPane: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  detailPane: {
    flexGrow: 0,
    flexShrink: 0,
    overflow: 'hidden',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.line300,
    backgroundColor: t.floor,
  },
  prompt: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});

const l = StyleSheet.create({
  ready: { fontFamily: fontFamily.semibold, color: t.green700 },
  // Ruling 452: one white list of orders parted by hairlines (inset to the words)
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28 },
  list: { ...card, overflow: 'hidden' },
  item: { backgroundColor: t.surface },
  hair: {
    position: 'absolute',
    top: 0,
    left: 10,
    // Ruling 511: ends on the 16 pt gutter like it starts (the search box above has it)
    right: 10,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.line300,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: TARGET,
    paddingHorizontal: 10,
    paddingVertical: 14,
  },
  // owner 12-12-2026: no grey press tint
  pressed: {},
  rowBuy: { paddingHorizontal: 10, paddingBottom: 14, marginTop: -6 },
  rowBuyIn: { paddingLeft: 10 + 64 + 12 },
  top: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  ref: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  refQuiet: { flexShrink: 1 },
  first: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19,
    color: t.ink900,
  },
  amount: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  stateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 10,
    marginTop: 3,
    marginBottom: 2,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 18 },
  link: { fontFamily: fontFamily.medium, fontSize: 14, color: t.link },
  noteRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  cartLink: { minHeight: TARGET, justifyContent: 'center' },
  photo: { width: 72 },
  state: { marginTop: 12, marginBottom: 6 },
  step: { flexDirection: 'row', gap: 12 },
  rail: { width: 24, alignItems: 'center' },
  node: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeDone: { borderColor: t.green700, backgroundColor: t.green700 },
  nodePart: { borderWidth: 7, borderColor: t.amber500, backgroundColor: t.surface },
  nodeTodo: { borderColor: t.line300, backgroundColor: t.surface },
  nodeRed: { borderColor: t.red700, backgroundColor: t.red700 },
  nodeEnd: { borderColor: t.ink600, backgroundColor: t.ink600 },
  bar: { flex: 1, width: 2, minHeight: 14, backgroundColor: t.line300 },
  barDone: { backgroundColor: t.green700 },
  stepBody: { flex: 1, paddingTop: 2, paddingBottom: 16 },
  stepLabel: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  labelPart: { color: t.amber800 },
  labelTodo: { fontFamily: fontFamily.medium, color: t.ink600 },
  labelRed: { color: t.red700 },
  line: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  // Ruling 452: the brand as plain grey words (no spaced capitals)
  brand: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  name: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  outcome: { marginTop: 2, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  declined: { color: t.red700 },
  total: { marginTop: 10 },
  addrName: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  gapTop: { marginTop: 14 },
  inv: {
    gap: 2,
    minHeight: TARGET,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  invText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  btns: { gap: 10, marginVertical: 8 },
  ok: { fontFamily: fontFamily.medium, fontSize: 14, color: t.green700 },
  area: {
    minHeight: 96,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.tile,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    textAlignVertical: 'top',
    backgroundColor: t.surface,
  },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
});
