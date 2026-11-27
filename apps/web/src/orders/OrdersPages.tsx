import { useId, useState, type FormEvent } from 'react';
import {
  CHANGE_REQUEST_LABELS,
  LINE_OUTCOME_LABELS,
  ORDER_LIST_DAYS,
  ORDER_STATE_LABELS,
  ORDER_STATE_NOTES,
  ORDER_STATE_TONE,
  ORDER_STATUS_DELAY_NOTE,
  orderTracker,
  orderStillMoving,
  orderBilled,
  OrderResponse,
  OrdersResponse,
  REMARKS_MAX,
  cleanRemarks,
  orderErrorText,
  rupees,
  pickupLine,
  shipToLabel,
  withText,
  type ChangeRequestState,
  type ChangeRequestType,
  type OrderDetail,
  type OrderPreviewLine,
  type OrderState,
  type OrderSummary,
  type OrderTone,
  type OrderTrackerStep,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { formatDmy, istParts } from '../account/format';
import { ErrorState } from '../account/EmptyState';
import { Icon } from '../account/icons';
import { HelpCard, SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery, type AccountQuery } from '../account/useAccountQuery';
import { MiniRows } from '../catalogue/MiniRows';
import { Photo, ProductCard } from '../catalogue/ProductCard';
import { RecentRows } from '../catalogue/RecentRows';
import { productHash, useCatalogueHome } from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { BuyAgainButton } from './BuyAgain';
import { byName, useOrdering } from './cart';
import { justSent } from './CheckoutPage';
import { OrderHelp } from './OrderHelp';
import { PickupFacts } from './DeliveryChoice';
import './orders.css';
import './orders-v2.css';
import '../account/phase4.css';
import { useUsageView } from '../usage';

/**
 * Ruling 397: grey waiting, amber part-way or on hold, green approved, green + check billed, red
 * declined. Ruling 452 (owner 26-11, "looks like AI slop"): the state is a small coloured dot and
 * words, not a filled chip. The `badge-*` name stays as the tone's hook (tests and the dot's
 * colour read it); `.or-chip` takes away the badge's fill and padding.
 */
const TONE: Readonly<Record<OrderTone, string>> = {
  grey: 'badge-neutral',
  amber: 'badge-soon',
  green: 'badge-paid',
  billed: 'badge-paid',
  red: 'badge-declined',
};

const REQUEST_STATE: Readonly<Record<ChangeRequestState, string>> = {
  sent: 'Sent to your salesperson',
  done: 'Done',
  declined: 'Your salesperson could not make it. Your GroNext team will call you.',
};

const day = (iso: string) => istParts(iso).date;
const when = (iso: string) => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

export const orderHash = (id: string) => `#order/${id}`;

export function StateChip({ state }: { state: OrderState }) {
  const tone = ORDER_STATE_TONE[state];
  return (
    <span className={cx('or-chip', TONE[tone])} data-tone={tone}>
      {tone === 'billed' ? (
        <Icon name="check" size={14} className="or-chip-ic" />
      ) : (
        <span className="or-dot" aria-hidden="true" />
      )}
      {ORDER_STATE_LABELS[state]}
    </span>
  );
}

const STEP_SAID: Readonly<Record<OrderTrackerStep['status'], string>> = {
  done: 'done',
  part: 'in progress',
  todo: 'not yet',
  stop: '',
};

/**
 * The order's progress, Amazon-like (Ruling 397): Received → Approved → Order confirmed →
 * Billed → Delivered, done steps dated, the step it is on in amber with its part-way word
 * ("Partially approved", "On hold", "Billed in part"), nothing under any step: which approval is
 * pending is never shown. Vertical on a phone, across on a wide screen.
 */
export function OrderTracker({ steps }: { steps: readonly OrderTrackerStep[] }) {
  if (steps.length === 0) return null;
  return (
    <ol className="ot" aria-label="Order progress">
      {steps.map((s, i) => (
        <li
          key={s.key}
          className={cx(
            'ot-step',
            `ot-${s.status}`,
            s.key === 'ended' && s.label === ORDER_STATE_LABELS.declined && 'ot-red',
          )}
          aria-current={s.status === 'part' ? 'step' : undefined}
        >
          <span className="ot-node" aria-hidden="true">
            {s.status === 'done' && <Icon name="check" size={14} />}
            {s.status === 'stop' && <Icon name="close" size={14} />}
          </span>
          {i < steps.length - 1 && <span className="ot-bar" aria-hidden="true" />}
          <span className="ot-text">
            <b className="ot-label">{s.label}</b>
            {STEP_SAID[s.status] && <span className="sr-only">, {STEP_SAID[s.status]}</span>}
            {s.at && <span className="ot-at">{when(s.at)}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Notice({
  q,
  what,
  list = false,
}: {
  q: AccountQuery<unknown>;
  what: string;
  /** Ruling 406: the orders list loads as order rows. */
  list?: boolean;
}) {
  if (q.state === 'loading')
    return list ? (
      <Skeleton shape="orders" rows={4} />
    ) : (
      <div className="mod">
        <Skeleton rows={4} />
      </div>
    );
  if (q.state === 'not_found')
    return (
      <p className="acct-notice" role="status">
        This order is not in your orders.
      </p>
    );
  if (q.state === 'ok' || q.state === 'off') return null;
  // review P1 point 64: the error block
  return <ErrorState what={what} code={q.code} onRetry={q.retry} />;
}

const unitsText = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`;
const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/** The order's lines as the list names them; an older API sends none (photos only then). */
function previewOf(o: OrderSummary): readonly OrderPreviewLine[] {
  return o.preview ?? [];
}

/**
 * One order in the list (owner 27-11, "looks empty"; Amazon's "Your Orders"). Ruling 452 still
 * holds: a white card, the state as a dot and words, no coloured edge, yellow only on buttons.
 *
 * Wide screens: a grey header strip (sent on, total, delivery or pickup and who sent it, the
 * reference with "View order details"), then the state and its note, each named line with its
 * photo, name and units, and the actions on the right (Track order, Buy again).
 * Phone: one row that opens the order: the first photo, the state with the day, the first
 * product's name and "+N more", and a chevron; Buy again under it.
 */
function OrderRow({ o }: { o: OrderSummary }) {
  const lines = previewOf(o);
  const photo = lines.find((l) => l.photoId)?.photoId ?? o.photos[0]?.id;
  const first = lines[0];
  const more = o.lineCount - (first ? 1 : 0);
  const named = lines.length > 0;
  const rest = o.lineCount - lines.length;
  const by = byName(o.placedBy).trim();
  return (
    <li className={cx('or', !photo && 'no-photo')}>
      {/* phone: the simple row */}
      <a className="or-link or-phone" href={orderHash(o.id)}>
        {photo && (
          <span className="or-photos" aria-hidden="true">
            <Photo id={photo} alt="" />
          </span>
        )}
        <span className="or-body">
          <span className="or-state">
            <StateChip state={o.state} />
            <span className="or-meta">{day(o.createdAt)}</span>
          </span>
          {first ? (
            <span className="or-first">
              <span className="or-first-name">{first.name}</span>
              {more > 0 && <span className="or-more"> +{more} more</span>}
            </span>
          ) : (
            <span className="or-meta">
              {productsText(o.lineCount)} · {unitsText(o.units)}
              {by && ` · ${by}`}
            </span>
          )}
          <span className="or-top">
            <b className="or-ref">{o.ref}</b>
            <b className="or-total">{rupees(o.totalInclGst)}</b>
          </span>
        </span>
        <Icon name="chevron" size={18} className="or-go" />
      </a>

      {/* wide: Amazon's order card */}
      <div className="ocard">
        <div className="ocard-head">
          <dl className="ocard-facts">
            <div>
              <dt>Order sent</dt>
              <dd>{day(o.createdAt)}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd className="ocard-total">{rupees(o.totalInclGst)}</dd>
            </div>
            <div>
              <dt>{o.fulfilment === 'pickup' ? 'Self-pickup' : 'Delivery'}</dt>
              <dd>{by ? by.replace(/^by /, 'Sent by ') : productsText(o.lineCount)}</dd>
            </div>
          </dl>
          <div className="ocard-ref">
            <span className="ocard-ref-no">Order # {o.ref}</span>
            <a className="ocard-ref-link" href={orderHash(o.id)}>
              View order details
            </a>
          </div>
        </div>
        <div className="ocard-body">
          <div className="ocard-main">
            <p className="ocard-state">
              <StateChip state={o.state} />
              <span className="ocard-note">{ORDER_STATE_NOTES[o.state]}</span>
            </p>
            {named ? (
              <ul className="ocard-items" aria-label={`Products in ${o.ref}`}>
                {lines.map((l, i) => (
                  <li key={i} className="ocard-item">
                    {l.productId ? (
                      <a
                        className="ocard-art"
                        href={productHash(l.productId)}
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        <Photo id={l.photoId} alt="" />
                      </a>
                    ) : (
                      <span className="ocard-art" aria-hidden="true">
                        <Photo id={l.photoId} alt="" />
                      </span>
                    )}
                    <span className="ocard-what">
                      {l.productId ? (
                        <a className="ocard-name" href={productHash(l.productId)}>
                          {l.name}
                        </a>
                      ) : (
                        <span className="ocard-name">{l.name}</span>
                      )}
                      <span className="ocard-sub">
                        {l.brand} · {unitsText(l.units)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              o.photos.length > 0 && (
                <ul className="ocard-shots" aria-hidden="true">
                  {o.photos.map((ph) => (
                    <li key={ph.id}>
                      <Photo id={ph.id} alt="" />
                    </li>
                  ))}
                </ul>
              )
            )}
            {named && rest > 0 && (
              <a className="ocard-rest" href={orderHash(o.id)}>
                +{productsText(rest)} more in this order
              </a>
            )}
            {!named && (
              <p className="or-meta">
                {productsText(o.lineCount)} · {unitsText(o.units)}
              </p>
            )}
          </div>
          <div className="ocard-acts">
            <a className="btn primary ocard-track" href={orderHash(o.id)}>
              <span className="btn-label">Track order</span>
            </a>
            <BuyAgainButton body={{ orderId: o.id }} name={`Buy order ${o.ref} again`} />
          </div>
        </div>
      </div>

      {/* Ruling 406: beside the row's link, never inside it (phone) */}
      <BuyAgainButton
        body={{ orderId: o.id }}
        look="small"
        name={`Buy order ${o.ref} again`}
        className="or-again"
      />
    </li>
  );
}

/**
 * `#orders` (Ruling 255): the firm's order requests of the last 180 days, newest first. Owner
 * 27-11 ("looks empty"): on a computer Amazon's side column, "Buy again" as small rows and the
 * help card; under the list, the products bought before and the person's recent rows, so the
 * page never ends in a grey field.
 */
export function OrdersPage() {
  const q = useAccountQuery('/orders', OrdersResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  const home = useCatalogueHome();
  const again = home.state === 'ok' ? (home.data?.boughtBefore ?? []) : [];
  return (
    <section className="page orders" aria-labelledby="t-orders">
      <div className="page-head">
        <h1 id="t-orders" className="page-title" tabIndex={-1}>
          Your orders
        </h1>
        {q.state === 'ok' && items.length > 0 && (
          <p className="or-count">
            {items.length} {items.length === 1 ? 'order' : 'orders'} in the last{' '}
            {ORDER_LIST_DAYS / 30} months
          </p>
        )}
      </div>
      <div className="split or-split">
        <div className="split-main">
          <Notice q={q} what="Your orders" list />
          {q.state === 'ok' &&
            (items.length === 0 ? (
              <div className="mod">
                <p className="empty">
                  Your firm has not sent an order request in the last {ORDER_LIST_DAYS / 30} months.
                </p>
                <a className="btn primary cart-go" href="#shop">
                  <span className="btn-label">Go to Shop</span>
                </a>
              </div>
            ) : (
              <ul className="mod or-list" aria-label="Your order requests">
                {items.map((o) => (
                  <OrderRow key={o.id} o={o} />
                ))}
              </ul>
            ))}
        </div>
        <aside className="split-side" aria-label="More for you">
          <MiniRows id="h-or-again" title="Buy again" href="#bought" items={again} />
          <HelpCard lead="Questions about an order?" text="Call your GroNext team" />
        </aside>
      </div>
      {again.length > 0 && (
        <section className="mod rail-mod or-rail" aria-labelledby="h-or-bought">
          <SectionHeader id="h-or-bought" title="Buy again" href="#bought" />
          <ul className="prail" aria-label="Buy again">
            {again.map((p) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </ul>
        </section>
      )}
      <RecentRows />
    </section>
  );
}

/** Cancel or change, sent to the salesperson (Ruling 257). */
function RequestForm({ order, onDone }: { order: OrderDetail; onDone: (o: OrderDetail) => void }) {
  const ids = useId();
  const [type, setType] = useState<ChangeRequestType | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<ChangeRequestType | null>(null);
  const count = [...cleanRemarks(text)].length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !type) return;
    if (type === 'change' && (count < 10 || count > REMARKS_MAX)) {
      setError(orderErrorText('request_text'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost(
        `/orders/${encodeURIComponent(order.id)}/requests`,
        { type, ...(text.trim() ? { text } : {}) },
        OrderResponse,
      );
      setSent(type);
      setType(null);
      setText('');
      onDone(r.data);
    } catch (err) {
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mod od-req" aria-labelledby={`${ids}-h`}>
      <SectionHeader id={`${ids}-h`} title="Need a change?" />
      <p className="co-text">
        Until it is billed you can ask your salesperson to cancel or change this order.
      </p>
      {type === null ? (
        <div className="od-req-acts">
          <button type="button" className="btn act" onClick={() => setType('cancel')}>
            Request cancel
          </button>
          <button type="button" className="btn act" onClick={() => setType('change')}>
            Request change
          </button>
        </div>
      ) : (
        <form className="report-form" onSubmit={(e) => void submit(e)} noValidate>
          <label className="report-label" htmlFor={`${ids}-t`}>
            {type === 'change' ? 'What should change?' : 'Anything to add? (optional)'}
          </label>
          <textarea
            id={`${ids}-t`}
            className="report-input report-area"
            rows={3}
            maxLength={REMARKS_MAX * 2}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {/* review P1 point 47: only the count (no "Plain text.") */}
          <p className="report-hint report-hint-count">
            <span className={cx('report-count', count > REMARKS_MAX && 'bad')}>
              {count} / {REMARKS_MAX}
            </span>
          </p>
          <div className="od-req-acts">
            <button type="submit" className={cx('btn primary', busy && 'busy')}>
              <span className="btn-label">
                {type === 'cancel' ? 'Send cancel request' : 'Send change request'}
              </span>
            </button>
            <button type="button" className="link" onClick={() => setType(null)}>
              Back
            </button>
          </div>
        </form>
      )}
      <div aria-live="polite">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
        {sent && (
          <p className="msg good" role="status">
            Sent to your salesperson. They will call you if anything is unclear.
          </p>
        )}
      </div>
    </section>
  );
}

/** `#order/<id>`: the past steps, the lines and what came of them, invoices and requests. */
/** Product id -> photo id for an order's first lines, from the cached orders list (else none). */
function useLinePhotos(id: string): ReadonlyMap<string, string> {
  const list = useAccountQuery('/orders', OrdersResponse);
  const o = list.state === 'ok' ? list.data?.items.find((x) => x.id === id) : undefined;
  const lines = o ? previewOf(o) : [];
  return new Map(
    lines.flatMap((l) => (l.productId && l.photoId ? [[l.productId, l.photoId] as const] : [])),
  );
}

export function OrderPage({
  id,
  onFindDocument,
}: {
  id: string;
  onFindDocument: (n: string) => void;
}) {
  const q = useAccountQuery(`/orders/${encodeURIComponent(id)}`, OrderResponse);
  useUsageView('order_view', id);
  const [fresh, setFresh] = useState<OrderDetail | null>(null);
  const { place } = useOrdering();
  const deliveries = useMe().features.deliveries;
  const o = fresh ?? (q.state === 'ok' ? q.data : undefined);
  // the line photos: the orders list (one cached read) names each order's lines with a photo
  const photos = useLinePhotos(id);

  if (!o)
    return (
      <section className="page od" aria-label="Order">
        <Notice q={q} what="This order" />
      </section>
    );

  return (
    <article className="page od" aria-labelledby="t-od">
      <div className="page-head">
        <a className="crumb" href="#orders">
          <Icon name="chevron" size={16} className="crumb-ic" />
          Orders
        </a>
        <h1 id="t-od" className="page-title" tabIndex={-1}>
          Order {o.ref}
        </h1>
      </div>
      {/* Amazon-v2 (owner 27-11, "not restyled last time"): Amazon's Order Details: one summary
          card (where it goes, where it stands, what it comes to), then the shipment card with the
          tracker and each product with its photo */}
      <p className="od-sub">
        Sent {when(o.createdAt)}
        {byName(o.placedBy)} <span className="od-sep" aria-hidden="true" /> Order # {o.ref}
      </p>
      <section className="mod od-sum" aria-label="Order summary">
        <div className="od-sum-col">
          <h2 className="od-sum-h">{o.pickup ? 'Self-pickup' : 'Delivery address'}</h2>
          {o.pickup ? (
            <p className="od-sum-text">{pickupLine(o.pickup)}</p>
          ) : o.shipTo ? (
            <p className="od-sum-text">
              <b>{shipToLabel(o.shipTo.name)}</b>
              {o.shipTo.lines.map((ln) => (
                <span key={ln}>{ln}</span>
              ))}
            </p>
          ) : null}
        </div>
        <div className="od-sum-col">
          <h2 className="od-sum-h">Status</h2>
          <p className="od-state-top">
            <StateChip state={o.state} />
          </p>
          <p className="od-note">{ORDER_STATE_NOTES[o.state]}</p>
          {orderStillMoving(o.state) && <p className="od-meta">{ORDER_STATUS_DELAY_NOTE}</p>}
        </div>
        <div className="od-sum-col od-sum-money">
          <h2 className="od-sum-h">Order summary</h2>
          <dl className="od-sum-dl">
            <div>
              <dt>Products</dt>
              <dd>{o.lines.length}</dd>
            </div>
            <div>
              <dt>Units</dt>
              <dd>{o.units}</dd>
            </div>
            <div className="od-sum-total">
              <dt>Total (incl. GST)</dt>
              <dd>{rupees(o.totalInclGst)}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="mod od-ship" aria-labelledby="h-od-lines">
        <div className="od-ship-head">
          {/* the address is in the summary card; a pickup's day and branch stay here */}
          {o.pickup && (
            <p className={cx('od-how', o.state === 'ready_for_pickup' && 'od-how-ready')}>
              {pickupLine(o.pickup)}
            </p>
          )}
          <OrderTracker steps={orderTracker(o, deliveries)} />
        </div>
        <SectionHeader id="h-od-lines" title="Products" />
        <ul className="co-lines od-lines">
          {o.lines.map((l) => {
            const label = LINE_OUTCOME_LABELS[l.outcome];
            const photo = l.productId ? photos.get(l.productId) : undefined;
            return (
              <li
                key={l.lineNo}
                className={cx('co-line od-line', l.outcome === 'declined' && 'od-off')}
              >
                <span className="od-line-art" aria-hidden="true">
                  <Photo id={photo} alt="" />
                </span>
                <span className="co-line-name">
                  {l.productId ? <a href={productHash(l.productId)}>{l.itemName}</a> : l.itemName}
                  <span className="cl-sub"> {l.brand}</span>
                  {l.bundle && <span className="cl-with"> Bundle {withText(l.bundle)}</span>}
                  {label && <span className="od-outcome">{label}</span>}
                  {l.outcome === 'changed' &&
                    (l.approvedUnits !== null || l.approvedUnitPriceInclGst !== null) && (
                      <span className="od-approved">
                        Approved: {l.approvedUnits ?? l.units}{' '}
                        {(l.approvedUnits ?? l.units) === 1 ? 'unit' : 'units'} at{' '}
                        {rupees(l.approvedUnitPriceInclGst ?? l.unitPriceInclGst)}
                      </span>
                    )}
                  <span className="co-line-units">
                    {l.units} × {rupees(l.unitPriceInclGst)}
                  </span>
                </span>
                <b className="co-line-total">{rupees(l.lineTotalInclGst)}</b>
              </li>
            );
          })}
        </ul>
        <p className="sum-line co-total">
          Total ({o.units} {o.units === 1 ? 'unit' : 'units'}):{' '}
          <b className="sum-fig">{rupees(o.totalInclGst)}</b>
        </p>
        <p className="sum-note">Incl. GST, as sent.</p>
        {/* review P1 point 49: no Buy again per line; one white "Buy all again" at the foot,
            once the order is billed */}
        {orderBilled(o.state) && (
          <BuyAgainButton body={{ orderId: o.id }} label="Buy all again" className="od-again" />
        )}
      </section>

      {o.invoices.length > 0 && (
        <section className="mod" aria-labelledby="h-od-in">
          <SectionHeader id="h-od-in" title="Invoices" />
          <ul className="od-ins">
            {o.invoices.map((i) => (
              <li key={i.number}>
                <button type="button" className="link" onClick={() => onFindDocument(i.number)}>
                  IN {i.number}
                </button>{' '}
                <span className="od-meta">{formatDmy(i.date)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mod" aria-labelledby="h-od-facts">
        <SectionHeader id="h-od-facts" title="Details" />
        <dl className="co-facts">
          {o.pickup ? (
            <PickupFacts p={o.pickup} />
          ) : (
            o.shipTo && (
              <div>
                <dt>Deliver to</dt>
                <dd>{[shipToLabel(o.shipTo.name), ...o.shipTo.lines].join(', ')}</dd>
              </div>
            )
          )}
          {o.partnerRef && (
            <div>
              <dt>Your reference</dt>
              <dd>{o.partnerRef}</dd>
            </div>
          )}
          {o.remarks && (
            <div>
              <dt>Remarks</dt>
              <dd className="report-text">{o.remarks}</dd>
            </div>
          )}
        </dl>
      </section>

      {o.requests.length > 0 && (
        <section className="mod" aria-labelledby="h-od-req">
          <SectionHeader id="h-od-req" title="Your requests" />
          <ul className="od-reqs">
            {o.requests.map((r) => (
              <li key={r.id}>
                <b>{CHANGE_REQUEST_LABELS[r.type]}</b>{' '}
                <span className="od-meta">{when(r.createdAt)}</span>
                <p className="od-meta">{REQUEST_STATE[r.state]}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {o.canRequest && place && <RequestForm order={o} onDone={setFresh} />}
      {/* Ruling 405: help with an order GroNext received (Owner and Purchaser, like the order). */}
      <OrderHelp orderId={o.id} canAsk={o.state !== 'not_sent'} />
      <HelpCard lead="Questions about this order?" text="Call your GroNext team" />
    </article>
  );
}

/** `#ordered/<id>`: the order request went (Ruling 263). */
export function OrderSentPage({ id }: { id: string }) {
  const q = useAccountQuery(`/orders/${encodeURIComponent(id)}`, OrderResponse);
  const o = justSent.get(id) ?? (q.state === 'ok' ? q.data : undefined);
  if (!o)
    return (
      <section className="page od" aria-label="Order">
        <Notice q={q} what="This order" />
      </section>
    );
  return (
    <section className="page done" aria-labelledby="t-done">
      <div className="mod done-card">
        <span className="done-ic" aria-hidden="true">
          <Icon name="check" size={28} />
        </span>
        <h1 id="t-done" className="page-title" tabIndex={-1}>
          Order request sent
        </h1>
        <p className="done-ref">
          Your reference is <b>{o.ref}</b> · <StateChip state={o.state} />
        </p>
        <p className="co-text">{ORDER_STATE_NOTES[o.state]}</p>
        {o.pickup && <p className="od-how">{pickupLine(o.pickup)}</p>}
        {orderStillMoving(o.state) && <p className="od-meta">{ORDER_STATUS_DELAY_NOTE}</p>}
        <p className="sum-line">
          Total ({o.units} {o.units === 1 ? 'unit' : 'units'}):{' '}
          <b className="sum-fig">{rupees(o.totalInclGst)}</b>
        </p>
      </div>
      <section className="mod" aria-labelledby="h-next">
        <SectionHeader id="h-next" title="What happens next" />
        <ol className="done-next">
          <li>Your salesperson checks it, confirms the price and terms and approves it.</li>
          <li>GroNext bills it. The invoice shows in Documents.</li>
          {o.pickup && (
            <li>
              When it is ready we tell you here. Collect it at the branch on the day you chose.
            </li>
          )}
          <li>You get a notification at each step. You can follow it in Orders.</li>
        </ol>
        <div className="done-acts">
          <a className="btn primary" href={orderHash(o.id)}>
            <span className="btn-label">View order</span>
          </a>
          <a className="btn act" href="#orders">
            Your orders
          </a>
          <a className="link" href="#shop">
            Continue shopping
          </a>
        </div>
      </section>
    </section>
  );
}
