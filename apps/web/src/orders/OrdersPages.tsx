import { useId, useState, type FormEvent } from 'react';
import {
  CHANGE_REQUEST_LABELS,
  LINE_OUTCOME_LABELS,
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
import { Photo } from '../catalogue/ProductCard';
import { productHash } from '../catalogue/useCatalogue';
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

/** The order's lines as the list names them; an older API sends none. */
function previewOf(o: OrderSummary): readonly OrderPreviewLine[] {
  return o.preview ?? [];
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
