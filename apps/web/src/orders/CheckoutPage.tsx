import { useId, useState, type FormEvent } from 'react';
import {
  OrderResponse,
  OrderReviewResponse,
  PARTNER_REF_RE,
  REMARKS_MAX,
  ShipToResponse,
  cleanPartnerRef,
  cleanRemarks,
  deliveryDraft,
  draftBody,
  orderErrorText,
  rupees,
  shipToLabel,
  withText,
  type CartLine,
  type DeliveryDraft,
  type OrderDetail,
  type OrderReview,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { HelpCard, SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';
import { cartSent, useCartState } from './cart';
import { PROBLEM_TEXT } from './CartPage';
import { DeliveryChoice, PickupFacts } from './DeliveryChoice';
import { GstRows, useGstSplit } from './gst';
import './orders.css';

/** The order just sent, so the success page shows at once (memory only; the page also asks). */
export const justSent = new Map<string, OrderDetail>();

const codeOf = (err: unknown) => (err instanceof ApiError ? err.code : undefined);

/** The lines and the total of what goes: the cart before the review, the server's review after. */
function SummaryLines({
  lines,
  units,
  total,
  note,
}: {
  lines: readonly CartLine[];
  units: number;
  total: string;
  note: string;
}) {
  const split = useGstSplit(lines, total);
  return (
    <>
      <ul className="co-lines">
        {lines.map((l) => (
          <li key={l.id} className="co-line">
            <span className="co-line-name">
              {l.product.name}
              {l.bundle && <span className="cl-with"> Bundle {withText(l.bundle)}</span>}
              {l.problem && <span className="cl-prob"> {PROBLEM_TEXT[l.problem]}</span>}
            </span>
            <span className="co-line-units">
              {l.units} × {l.unitPriceInclGst !== null ? rupees(l.unitPriceInclGst) : '–'}
            </span>
            <b className="co-line-total">
              {l.lineTotalInclGst !== null ? rupees(l.lineTotalInclGst) : ''}
            </b>
          </li>
        ))}
      </ul>
      <p className="sum-line co-total">
        <span>
          Total ({units} {units === 1 ? 'unit' : 'units'})
        </span>
        <b className="sum-fig">{rupees(total)}</b>
      </p>
      {/* review P1 point 39: the taxable value and GST, when every line's rate is known */}
      {split && <GstRows split={split} />}
      <p className="sum-note">{note}</p>
    </>
  );
}

/**
 * `#checkout` (plan 13, Rulings 247-253): deliver to one of the firm's SAP addresses, remarks and
 * the partner's own reference, then the server's review of exactly what goes (its prices, its
 * hash), and "Send order request" (never a code: owner 23-11-2026). No payment terms, no CD, no Pay now:
 * the salesperson completes the terms (Ruling 251). On a wide screen the order summary and the
 * send button stay in a column beside the form (Ruling 276).
 */
export function CheckoutPage() {
  const ids = useId();
  const firmId = useMe().firm.id;
  const ship = useAccountQuery('/orders/ship-to', ShipToResponse);
  const { cart } = useCartState();
  const [shipToId, setShipToId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState('');
  const [ref, setRef] = useState('');
  const [review, setReview] = useState<OrderReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  // Ruling 402: delivery or self-pickup, part of the order draft (memory, per firm).
  const [draft, setDraftState] = useState<DeliveryDraft>(() => deliveryDraft.get(firmId));
  const setDraft = (d: DeliveryDraft) => {
    deliveryDraft.set(firmId, d);
    setDraftState(d);
    edit();
  };
  const pickup = draft.fulfilment === 'pickup';

  const addresses = ship.state === 'ok' ? (ship.data?.items ?? []) : [];
  const chosen = shipToId ?? addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null;
  const remarksCount = [...cleanRemarks(remarks)].length;

  const edit = () => {
    setReview(null);
    setSendError(null);
  };

  async function doReview(e?: FormEvent, again = false) {
    e?.preventDefault();
    if (busy && !again) return;
    const how = pickup ? draftBody(draft) : null;
    if (how !== null && !how.ok) {
      setError(orderErrorText(how.code));
      return;
    }
    if (!pickup && !chosen) {
      setError(orderErrorText('ship_to_unknown'));
      return;
    }
    if (remarksCount > REMARKS_MAX) {
      setError(orderErrorText('remarks_too_long'));
      return;
    }
    const pr = cleanPartnerRef(ref);
    if (pr !== null && !PARTNER_REF_RE.test(pr)) {
      setError(orderErrorText('partner_ref_invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    setSendError(null);
    try {
      const body = {
        ...(how !== null && how.ok ? how.body : { shipToId: chosen }),
        ...(remarks.trim() ? { remarks } : {}),
        ...(pr ? { partnerRef: pr } : {}),
      };
      const r = await apiPost('/orders/review', body, OrderReviewResponse);
      setReview(r.data);
    } catch (err) {
      setReview(null);
      setError(orderErrorText(codeOf(err)));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (busy || !review) return;
    const how = pickup ? draftBody(draft) : null;
    if ((how !== null && !how.ok) || (!pickup && !chosen)) return;
    setBusy(true);
    setSendError(null);
    try {
      const r = await apiPost(
        '/orders',
        {
          ...(how !== null && how.ok ? how.body : { shipToId: chosen }),
          ...(review.remarks ? { remarks: review.remarks } : {}),
          ...(review.partnerRef ? { partnerRef: review.partnerRef } : {}),
          payloadHash: review.payloadHash,
        },
        OrderResponse,
      );
      justSent.set(r.data.id, r.data);
      deliveryDraft.clear(firmId);
      cartSent(firmId);
      window.location.hash = `#ordered/${r.data.id}`;
    } catch (err) {
      const c = codeOf(err);
      if (c === 'cart_changed') {
        // The cart or a price moved: review again, so the partner sees what goes now.
        setReview(null);
        await doReview(undefined, true);
        setError(orderErrorText(c));
        return;
      }
      setSendError(orderErrorText(c));
    } finally {
      setBusy(false);
    }
  }

  if (cart !== null && cart.lines.length === 0 && !review)
    return (
      <section className="page checkout" aria-labelledby="t-co">
        <div className="page-head">
          <h1 id="t-co" className="page-title" tabIndex={-1}>
            Delivery
          </h1>
        </div>
        <div className="mod cart-empty">
          <p className="empty-big">Your cart is empty.</p>
          <a className="btn primary cart-go" href="#shop">
            <span className="btn-label">Go to Shop</span>
          </a>
        </div>
      </section>
    );

  return (
    <section className="page checkout" aria-labelledby="t-co">
      <div className="page-head co-head">
        <a className="crumb" href="#cart">
          Back to cart
        </a>
        <h1 id="t-co" className="page-title" tabIndex={-1}>
          {review ? 'Review and send' : 'Delivery'}
        </h1>
        {/* review P0 point 46: the two steps, so the dealer knows where they are */}
        <ol className="co-steps" aria-label="Steps">
          <li className={cx(!review && 'on')} aria-current={!review ? 'step' : undefined}>
            <span className="co-step-n">1</span> Delivery
          </li>
          <li className={cx(review && 'on')} aria-current={review ? 'step' : undefined}>
            <span className="co-step-n">2</span> Review and send
          </li>
        </ol>
      </div>

      <div className="co-cols">
        <form className="mod co-form" onSubmit={(e) => void doReview(e)} noValidate>
          <DeliveryChoice draft={draft} onDraft={setDraft} disabled={busy} now={Date.now()}>
            <div className="co-ship">
              <p className="pk-label">Deliver to</p>
              {ship.state === 'loading' ? (
                <Skeleton rows={2} />
              ) : addresses.length === 0 ? (
                <p className="co-text">
                  Your firm has no delivery address with GroNext yet. Call your GroNext team to add
                  one.
                </p>
              ) : (
                <ul className="ship-list">
                  {addresses.map((a) => (
                    <li key={a.id}>
                      <label className={cx('ship', chosen === a.id && 'ship-on')}>
                        <input
                          type="radio"
                          className="how-radio"
                          name={`${ids}-ship`}
                          value={a.id}
                          checked={chosen === a.id}
                          onChange={() => {
                            setShipToId(a.id);
                            edit();
                          }}
                        />
                        <span className="ship-body">
                          <span className="ship-name">
                            <b>{shipToLabel(a.name)}</b>
                            {a.isDefault && <span className="tag">Default</span>}
                          </span>
                          {a.lines.length > 0 && (
                            <span className="ship-line">{a.lines.join(', ')}</span>
                          )}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <p className="co-hint">Addresses are the ones GroNext holds for your firm.</p>
            </div>
          </DeliveryChoice>

          <label className="report-label" htmlFor={`${ids}-rem`}>
            Remarks for your salesperson (optional)
          </label>
          <textarea
            id={`${ids}-rem`}
            className="report-input report-area co-rem"
            rows={3}
            maxLength={REMARKS_MAX * 2}
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              edit();
            }}
          />
          {/* review P1 point 47: only the count (no "Plain text.") */}
          <p className="report-hint report-hint-count">
            <span className={cx('report-count', remarksCount > REMARKS_MAX && 'bad')}>
              {remarksCount} / {REMARKS_MAX}
            </span>
          </p>
          <label className="report-label" htmlFor={`${ids}-ref`}>
            Your reference (optional)
          </label>
          <input
            id={`${ids}-ref`}
            className="report-input"
            maxLength={30}
            autoComplete="off"
            aria-describedby={`${ids}-refh`}
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
              edit();
            }}
          />
          <p id={`${ids}-refh`} className="report-hint">
            <span>For example, your PO number.</span>
          </p>
          <div aria-live="polite">
            {error && (
              <p className="msg bad" role="alert">
                {error}
              </p>
            )}
          </div>
          {!review && (
            <button
              type="submit"
              className={cx('btn primary co-act', busy && 'busy')}
              disabled={!pickup && addresses.length === 0}
            >
              <span className="btn-label">Continue</span>
            </button>
          )}
        </form>

        <aside className="co-side" aria-label="Order summary">
          {review ? (
            <section className="mod co-review" aria-labelledby={`${ids}-rv`}>
              <SectionHeader id={`${ids}-rv`} title="Your order request" />
              <SummaryLines
                lines={review.lines}
                units={review.units}
                total={review.totalInclGst}
                note="Incl. GST."
              />
              <dl className="co-facts">
                {review.pickup ? (
                  <PickupFacts p={review.pickup} />
                ) : (
                  review.shipTo && (
                    <div>
                      <dt>Deliver to</dt>
                      <dd>
                        {[shipToLabel(review.shipTo.name), ...review.shipTo.lines].join(', ')}
                      </dd>
                    </div>
                  )
                )}
                {review.remarks && (
                  <div>
                    <dt>Remarks</dt>
                    <dd className="report-text">{review.remarks}</dd>
                  </div>
                )}
                {review.partnerRef && (
                  <div>
                    <dt>Your reference</dt>
                    <dd>{review.partnerRef}</dd>
                  </div>
                )}
              </dl>
              <button type="button" className="link" onClick={edit}>
                Change
              </button>
              <div className="co-send">
                <div aria-live="polite">
                  {sendError && (
                    <p className="msg bad" role="alert">
                      {sendError}
                    </p>
                  )}
                </div>
                {/* review P1 point 48: what happens next, before the dealer sends */}
                <p className="co-next">
                  Your salesperson confirms the order. You will see each step in Orders.
                </p>
                {/* the one orange button: the final step of an order (the button rule) */}
                <button
                  type="button"
                  className={cx('btn primary buy co-act', busy && 'busy')}
                  onClick={() => void send()}
                >
                  <span className="btn-label">Send order request</span>
                </button>
              </div>
            </section>
          ) : (
            <section className="mod co-review co-cart" aria-labelledby={`${ids}-cs`}>
              <SectionHeader id={`${ids}-cs`} title="In your cart" />
              {cart === null ? (
                <Skeleton rows={3} />
              ) : (
                <SummaryLines
                  lines={cart.lines}
                  units={cart.units}
                  total={cart.totalInclGst}
                  note={
                    pickup
                      ? 'Incl. GST. Choose the branch, day and time, and continue to check the order before you send it.'
                      : 'Incl. GST. Choose the address and continue to check the order before you send it.'
                  }
                />
              )}
            </section>
          )}
        </aside>
      </div>
      <HelpCard lead="Questions about this order?" text="Call your GroNext team" />
    </section>
  );
}
