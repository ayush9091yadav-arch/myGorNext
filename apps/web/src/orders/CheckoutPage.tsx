import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  CONFIRM_CODE_RE,
  CONFIRM_RESEND_SECONDS,
  ConfirmCodeResponse,
  OrderResponse,
  OrderReviewResponse,
  PARTNER_REF_RE,
  REMARKS_MAX,
  ShipToResponse,
  cleanPartnerRef,
  cleanRemarks,
  orderErrorText,
  rupees,
  withText,
  type CartLine,
  type OrderDetail,
  type OrderReview,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { HelpCard, SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';
import { cartSent, useCartState } from './cart';
import { PROBLEM_TEXT } from './CartPage';
import './orders.css';

/** The order just sent, so the success page shows at once (memory only; the page also asks). */
export const justSent = new Map<string, OrderDetail>();

const codeOf = (err: unknown) => (err instanceof ApiError ? err.code : undefined);

/** The fresh WhatsApp code for an order above the value (Ruling 250). */
function ConfirmStep({
  review,
  busy,
  error,
  onSend,
}: {
  review: OrderReview;
  busy: boolean;
  error: string | null;
  onSend: (code: string) => void;
}) {
  const ids = useId();
  const [sent, setSent] = useState<{ sentTo: string; at: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!sent) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [sent]);

  const wait = sent ? Math.max(0, CONFIRM_RESEND_SECONDS - Math.floor((now - sent.at) / 1000)) : 0;

  async function ask() {
    if (asking) return;
    setAsking(true);
    setAskError(null);
    try {
      const r = await apiPost(
        '/orders/confirm-code',
        { payloadHash: review.payloadHash },
        ConfirmCodeResponse,
      );
      setSent({ sentTo: r.data.sentTo, at: Date.now() });
      setNow(Date.now());
      setCode('');
    } catch (err) {
      setAskError(orderErrorText(codeOf(err)));
    } finally {
      setAsking(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!CONFIRM_CODE_RE.test(code)) {
      setAskError('Enter the 6-digit code.');
      return;
    }
    setAskError(null);
    onSend(code);
  };

  return (
    <section className="mod co-confirm" aria-labelledby={`${ids}-h`}>
      <SectionHeader id={`${ids}-h`} title="Confirm with a code" />
      <p className="co-text">
        For an order of this value we send a fresh code on WhatsApp to your registered number, so
        only you can send it.
      </p>
      {!sent ? (
        <button
          type="button"
          className={cx('btn primary co-act', asking && 'busy')}
          onClick={() => void ask()}
        >
          <span className="btn-label">Send code on WhatsApp</span>
        </button>
      ) : (
        <form className="co-code" onSubmit={submit} noValidate>
          <p className="co-text" role="status">
            Code sent to {sent.sentTo}. It works for 5 minutes.
          </p>
          <label className="report-label" htmlFor={`${ids}-code`}>
            6-digit code
          </label>
          <input
            id={`${ids}-code`}
            className="report-input co-code-in"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <button type="submit" className={cx('btn primary co-act', busy && 'busy')}>
            <span className="btn-label">Confirm and send order request</span>
          </button>
          {wait > 0 ? (
            <p className="co-hint">You can ask for a new code in {wait} s.</p>
          ) : (
            <button type="button" className="link co-resend" onClick={() => void ask()}>
              Send a new code
            </button>
          )}
        </form>
      )}
      <div aria-live="polite">
        {(askError ?? error) && (
          <p className="msg bad" role="alert">
            {askError ?? error}
          </p>
        )}
      </div>
    </section>
  );
}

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
        Total ({units} {units === 1 ? 'unit' : 'units'}): <b className="sum-fig">{rupees(total)}</b>
      </p>
      <p className="sum-note">{note}</p>
    </>
  );
}

/**
 * `#checkout` (plan 13, Rulings 247-253): deliver to one of the firm's SAP addresses, remarks and
 * the partner's own reference, then the server's review of exactly what goes (its prices, its
 * hash), a code above the value, and "Send order request". No payment terms, no CD, no Pay now:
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
    if (!chosen) {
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
        shipToId: chosen,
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

  async function send(code?: string) {
    if (busy || !review || !chosen) return;
    setBusy(true);
    setSendError(null);
    try {
      const r = await apiPost(
        '/orders',
        {
          shipToId: chosen,
          ...(review.remarks ? { remarks: review.remarks } : {}),
          ...(review.partnerRef ? { partnerRef: review.partnerRef } : {}),
          payloadHash: review.payloadHash,
          ...(code ? { code } : {}),
        },
        OrderResponse,
      );
      justSent.set(r.data.id, r.data);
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
            Review your order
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
          Review your order
        </h1>
      </div>

      <div className="co-cols">
        <form className="mod co-form" onSubmit={(e) => void doReview(e)} noValidate>
          <fieldset className="co-ship" disabled={busy}>
            <legend className="sec-title">Deliver to</legend>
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
                        name={`${ids}-ship`}
                        value={a.id}
                        checked={chosen === a.id}
                        onChange={() => {
                          setShipToId(a.id);
                          edit();
                        }}
                      />
                      <span className="ship-body">
                        <b>{a.name}</b>
                        {a.isDefault && <span className="tag">Default</span>}
                        {a.lines.map((l, i) => (
                          <span key={i} className="ship-line">
                            {l}
                          </span>
                        ))}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="co-hint">Addresses are the ones GroNext holds for your firm.</p>
          </fieldset>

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
          <p className="report-hint">
            <span>Plain text.</span>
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
              disabled={addresses.length === 0}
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
                note="Incl. GST · indicative. This is an order request: your salesperson checks it, confirms the price and terms and approves it. The invoice price is final."
              />
              <dl className="co-facts">
                <div>
                  <dt>Deliver to</dt>
                  <dd>
                    {review.shipTo.name}, {review.shipTo.lines.join(', ')}
                  </dd>
                </div>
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
              {!review.confirmNeeded && (
                <div className="co-send">
                  <div aria-live="polite">
                    {sendError && (
                      <p className="msg bad" role="alert">
                        {sendError}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={cx('btn primary co-act', busy && 'busy')}
                    onClick={() => void send()}
                  >
                    <span className="btn-label">Send order request</span>
                  </button>
                </div>
              )}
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
                  note="Incl. GST · indicative. Choose the address and continue to check the order before you send it."
                />
              )}
            </section>
          )}
        </aside>
        {review?.confirmNeeded && (
          <ConfirmStep
            key={review.payloadHash}
            review={review}
            busy={busy}
            error={sendError}
            onSend={(c) => void send(c)}
          />
        )}
      </div>
      <HelpCard lead="Questions about this order?" text="Call your GroNext team" />
    </section>
  );
}
