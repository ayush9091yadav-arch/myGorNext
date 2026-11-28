import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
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
  modelText,
  orderErrorText,
  rupees,
  shipToLabel,
  withText,
  type CartLine,
  type DeliveryDraft,
  type OrderDetail,
  type OrderReview,
  type ShipTo,
} from '@mygronext/shared';
import { ApiError, apiPost } from '../api/client';
import { HelpCard, SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { Photo, PriceFig, WordClamp } from '../catalogue/ProductCard';
import { useMe } from '../session';
import { cartSent, useCartState } from './cart';
import { PROBLEM_TEXT } from './CartPage';
import { DeliveryChoice, PickupFacts } from './DeliveryChoice';
import { GstRows, useGstSplit } from './gst';
import './orders.css';

/** The order just sent, so the success page shows at once (memory only; the page also asks). */
export const justSent = new Map<string, OrderDetail>();

/** Review P1 point 48: said above "Send order request" (web and phone). */
export const NEXT_STEP_TEXT =
  'Your salesperson confirms the order. You will see each step in Orders.';

const codeOf = (err: unknown) => (err instanceof ApiError ? err.code : undefined);
const unitsWord = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`;

/** The total and, when every line's rate is known, its taxable value and GST (point 39). */
function TotalRows({
  lines,
  units,
  total,
}: {
  lines: readonly CartLine[];
  units: number;
  total: string;
}) {
  const split = useGstSplit(lines, total);
  return (
    <>
      <p className="sum-line co-total">
        <span>Total ({unitsWord(units)})</span>
        <b className="sum-fig">{rupees(total)}</b>
      </p>
      {split && <GstRows split={split} />}
    </>
  );
}

/** Step 1's summary: the cart's lines, small (a 40 px photo, the name, units × price, total). */
function CartLines({ lines }: { lines: readonly CartLine[] }) {
  return (
    <ul className="co-lines">
      {lines.map((l) => (
        <li key={l.id} className="co-line">
          <span className="co-line-art" aria-hidden="true">
            <Photo id={l.product.photo?.id} alt="" glyph={CATEGORY_GLYPH[l.product.category]} />
          </span>
          <span className="co-line-name">
            <WordClamp text={l.product.name} />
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
  );
}

/** A review card's heading with its own "Change" on the right (Baymard: an edit link per block). */
function CardHead({
  id,
  title,
  change,
}: {
  id: string;
  title: string;
  change: { label: string; onClick: () => void } | { label: string; href: string };
}) {
  return (
    <div className="sec-head co-card-head">
      <h2 id={id} className="sec-title">
        {title}
      </h2>
      {'href' in change ? (
        <a className="co-change" href={change.href} aria-label={change.label}>
          Change
        </a>
      ) : (
        <button
          type="button"
          className="co-change"
          aria-label={change.label}
          onClick={change.onClick}
        >
          Change
        </button>
      )}
    </div>
  );
}

/**
 * Step 2 (Amazon's "Review your order"): what goes, as three white cards, each with its own
 * Change: how it comes, the items with their photos, and the partner's note. Facts only, nothing
 * new (the server's review: its prices, its address or booking).
 */
function ReviewCards({
  review,
  onChange,
}: {
  review: OrderReview;
  onChange: (target: 'how' | 'note') => void;
}) {
  const ids = useId();
  const note = review.remarks !== null || review.partnerRef !== null;
  return (
    <div className="co-main-cards">
      <section className="mod co-card" aria-labelledby={`${ids}-d`}>
        <CardHead
          id={`${ids}-d`}
          title="Delivery"
          change={{ label: 'Change how you get it', onClick: () => onChange('how') }}
        />
        <dl className="co-facts">
          <div>
            <dt>Method</dt>
            <dd>{review.pickup ? "I'll collect" : 'Delivery to my shop'}</dd>
          </div>
          {review.pickup ? (
            <PickupFacts p={review.pickup} />
          ) : (
            review.shipTo && (
              <div>
                <dt>Deliver to</dt>
                <dd className="co-addr">
                  <b>{shipToLabel(review.shipTo.name)}</b>
                  {review.shipTo.lines.length > 0 && <span>{review.shipTo.lines.join(', ')}</span>}
                </dd>
              </div>
            )
          )}
        </dl>
      </section>

      <section className="mod co-card" aria-labelledby={`${ids}-i`}>
        <CardHead
          id={`${ids}-i`}
          title={`Items (${unitsWord(review.units)})`}
          change={{ label: 'Change the items in your cart', href: '#cart' }}
        />
        <ul className="co-items">
          {review.lines.map((l) => {
            const p = l.product;
            const model = modelText(p.model);
            return (
              <li key={l.id} className="co-item">
                <span className="co-item-art" aria-hidden="true">
                  <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />
                </span>
                <div className="co-item-body">
                  <span className="co-item-name" title={p.name}>
                    <WordClamp text={p.name} />
                  </span>
                  <span className="co-item-sub">
                    {p.brand}
                    {model ? ` · ${model}` : ''}
                  </span>
                  {l.bundle && <span className="cl-with">Bundle {withText(l.bundle)}</span>}
                  {l.priceWas !== null && (
                    <span className="cl-was" role="note">
                      Price changed since you added it: was {rupees(l.priceWas)}
                    </span>
                  )}
                  <span className="co-item-units">
                    {l.units} × {l.unitPriceInclGst !== null ? rupees(l.unitPriceInclGst) : '–'}
                  </span>
                </div>
                {l.lineTotalInclGst !== null && (
                  <PriceFig amount={l.lineTotalInclGst} className="co-item-total" />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="mod co-card" aria-labelledby={`${ids}-n`}>
        <CardHead
          id={`${ids}-n`}
          title="Your note"
          change={{ label: 'Change your remarks and reference', onClick: () => onChange('note') }}
        />
        {note ? (
          <dl className="co-facts">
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
        ) : (
          <p className="co-text">No remarks or reference.</p>
        )}
      </section>
    </div>
  );
}

/**
 * The delivery address as Amazon shows it: the chosen one (the default first) as one card with a
 * "Change" button; Change opens the whole list as cards, and choosing one closes it again.
 */
function AddressPick({
  name,
  items,
  chosen,
  onPick,
  disabled,
}: {
  name: string;
  items: readonly ShipTo[];
  chosen: string | null;
  onPick: (id: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const cur = items.find((a) => a.id === chosen) ?? items[0];
  const body = (a: ShipTo) => (
    <span className="ship-body">
      <span className="ship-name">
        <b>{shipToLabel(a.name)}</b>
        {a.isDefault && <span className="tag">Default</span>}
      </span>
      {a.lines.length > 0 && <span className="ship-line">{a.lines.join(', ')}</span>}
    </span>
  );
  if (!open && cur)
    return (
      <div className="ship ship-on ship-one" aria-label="Deliver to">
        {body(cur)}
        {items.length > 1 && (
          <button
            type="button"
            className="co-change"
            aria-label="Change the delivery address"
            disabled={disabled}
            onClick={() => setOpen(true)}
          >
            Change
          </button>
        )}
      </div>
    );
  return (
    <ul className="ship-list">
      {items.map((a) => (
        <li key={a.id}>
          <label className={cx('ship', chosen === a.id && 'ship-on')}>
            <input
              type="radio"
              className="how-radio"
              name={name}
              value={a.id}
              checked={chosen === a.id}
              onChange={() => onPick(a.id)}
              onClick={() => setOpen(false)}
            />
            {body(a)}
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * `#checkout` (plan 13, Rulings 247-253, 402; redesign Ruling 446): step 1 "Delivery" (how it
 * comes, the firm's SAP addresses or a branch booking, remarks and the partner's reference), then
 * step 2 "Review and send": the server's review of exactly what goes (its prices, its hash) as
 * cards with their own Change, and "Send order request" (never a code: owner 23-11-2026). No
 * payment terms, no CD, no Pay now (Ruling 251). The step's one button sits with the total: in
 * the summary column on a computer (Ruling 276), in a bar pinned above the tab bar on a phone.
 */
export function CheckoutPage() {
  const ids = useId();
  const formId = `${ids}-form`;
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
    // owner 27-11: a message about the old choice (e.g. "Choose a branch…" after switching back
    // to delivery) goes as soon as the choice changes
    setError(null);
    edit();
  };
  const pickup = draft.fulfilment === 'pickup';

  const addresses = ship.state === 'ok' ? (ship.data?.items ?? []) : [];
  const chosen = shipToId ?? addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null;
  const remarksCount = [...cleanRemarks(remarks)].length;

  // A step change takes the reader to the new step (keyboard and screen readers too): the
  // heading, or, after a review card's Change, the field that card names (review, Ruling 446).
  const title = useRef<HTMLHeadingElement>(null);
  const step = review ? 2 : 1;
  const shownStep = useRef(step);
  const changeTo = useRef<'how' | 'note' | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    const target = changeTo.current;
    changeTo.current = null;
    const field =
      target === 'note'
        ? document.getElementById(`${ids}-rem`)
        : target === 'how'
          ? form.current?.querySelector<HTMLInputElement>('.co-how input:checked')
          : null;
    // the new step opens from its top, clear of the sticky band (owner 28-11: the steps were half
    // hidden under it); then the focus goes to the heading or the field the card named
    window.scrollTo?.(0, 0);
    if (field) field.focus();
    else title.current?.focus({ preventScroll: true });
  }, [step, ids]);

  // Room under the page for the phone's bar, however tall its message makes it.
  const bar = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() =>
      page.current?.style.setProperty('--co-bar-h', `${el.offsetHeight}px`),
    );
    ro.observe(el);
    return () => ro.disconnect();
  });

  const edit = () => {
    setReview(null);
    setSendError(null);
  };
  const change = (target: 'how' | 'note') => {
    changeTo.current = target;
    setError(null);
    edit();
  };

  async function doReview(e?: FormEvent, again = false): Promise<boolean> {
    e?.preventDefault();
    if (busy && !again) return false;
    const how = pickup ? draftBody(draft) : null;
    if (how !== null && !how.ok) {
      setError(orderErrorText(how.code));
      return false;
    }
    if (!pickup && !chosen) {
      setError(orderErrorText('ship_to_unknown'));
      return false;
    }
    if (remarksCount > REMARKS_MAX) {
      setError(orderErrorText('remarks_too_long'));
      return false;
    }
    const pr = cleanPartnerRef(ref);
    if (pr !== null && !PARTNER_REF_RE.test(pr)) {
      setError(orderErrorText('partner_ref_invalid'));
      return false;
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
      return true;
    } catch (err) {
      setReview(null);
      setError(orderErrorText(codeOf(err)));
      return false;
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
        // The cart or a price moved: review again, so the partner sees what goes now. The old
        // review stays on screen until the new one arrives (no flash of step 1); the words say
        // why only when the new review came, else the review's own error stands.
        if (await doReview(undefined, true)) setError(orderErrorText(c));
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

  // The bar's figure: the server's total once reviewed, the cart's before.
  const barTotal = review?.totalInclGst ?? cart?.totalInclGst ?? null;
  const barUnits = review?.units ?? cart?.units ?? 0;
  const message = sendError ?? error;

  return (
    <section ref={page} className="page checkout" aria-labelledby="t-co">
      <div className="page-head co-head">
        <a className="crumb" href="#cart">
          Back to cart
        </a>
        <h1 id="t-co" ref={title} className="page-title" tabIndex={-1}>
          {review ? 'Review your order' : 'Delivery'}
        </h1>
        {/* review P0 point 46: the two steps, so the dealer knows where they are */}
        <ol className="co-steps" aria-label="Steps">
          <li
            className={cx(!review && 'on', review && 'done')}
            aria-current={!review ? 'step' : undefined}
          >
            <span className="co-step-n">1</span> Delivery
          </li>
          <li className={cx(review && 'on')} aria-current={review ? 'step' : undefined}>
            <span className="co-step-n">2</span> Review
          </li>
        </ol>
      </div>

      <div className="co-cols">
        <div className="co-main">
          {review ? (
            <ReviewCards review={review} onChange={change} />
          ) : (
            <form
              ref={form}
              id={formId}
              className="co-form"
              onSubmit={(e) => void doReview(e)}
              noValidate
              aria-busy={busy || undefined}
            >
              <div className="mod co-card">
                <DeliveryChoice draft={draft} onDraft={setDraft} disabled={busy} now={Date.now()}>
                  <div className="co-ship">
                    <p className="pk-label">Deliver to</p>
                    {ship.state === 'loading' ? (
                      <Skeleton rows={2} />
                    ) : ship.state === 'error' ? (
                      <p className="co-text">
                        Your addresses could not be read. Check your connection and open this page
                        again.
                      </p>
                    ) : addresses.length === 0 ? (
                      <p className="co-text">
                        Your Business Partner account has no delivery address with GroNext yet. Call
                        your GroNext team to add one, or choose I&apos;ll collect.
                      </p>
                    ) : (
                      <AddressPick
                        name={`${ids}-ship`}
                        items={addresses}
                        chosen={chosen}
                        onPick={(id) => {
                          setShipToId(id);
                          edit();
                        }}
                        disabled={busy}
                      />
                    )}
                    <p className="co-hint">
                      Addresses are the ones GroNext holds for you. To add one, call your GroNext
                      team.
                    </p>
                  </div>
                </DeliveryChoice>
              </div>

              <div className="mod co-card co-note">
                <SectionHeader id={`${ids}-nh`} title="Your note (optional)" />
                <label className="report-label" htmlFor={`${ids}-rem`}>
                  Remarks (if any)
                </label>
                <textarea
                  id={`${ids}-rem`}
                  className="report-input report-area co-rem"
                  rows={3}
                  maxLength={REMARKS_MAX * 2}
                  aria-describedby={`${ids}-remc`}
                  value={remarks}
                  onChange={(e) => {
                    setRemarks(e.target.value);
                    edit();
                  }}
                />
                {/* review P1 point 47: only the count (no "Plain text.") */}
                <p id={`${ids}-remc`} className="report-hint report-hint-count">
                  <span className={cx('report-count', remarksCount > REMARKS_MAX && 'bad')}>
                    {remarksCount} / {REMARKS_MAX}
                  </span>
                </p>
                <label className="report-label" htmlFor={`${ids}-ref`}>
                  Your reference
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
              </div>
            </form>
          )}
        </div>

        <aside className="co-side" aria-label="Order summary">
          {review ? (
            <section className="mod co-review co-sum" aria-labelledby={`${ids}-rv`}>
              <SectionHeader id={`${ids}-rv`} title="Order summary" />
              <TotalRows lines={review.lines} units={review.units} total={review.totalInclGst} />
              <p className="sum-note">Incl. GST.</p>
              {/* review P1 point 48: what happens next, before the dealer sends */}
              <p className="co-next">{NEXT_STEP_TEXT}</p>
            </section>
          ) : (
            <section className="mod co-review co-cart" aria-labelledby={`${ids}-cs`}>
              <SectionHeader id={`${ids}-cs`} title="In your cart" />
              {cart === null ? (
                <Skeleton rows={3} />
              ) : (
                <>
                  <CartLines lines={cart.lines} />
                  <TotalRows lines={cart.lines} units={cart.units} total={cart.totalInclGst} />
                  <p className="sum-note">
                    {pickup
                      ? 'Incl. GST. Choose the branch, day and time, then check the order before you send it.'
                      : 'Incl. GST. Choose the address, then check the order before you send it.'}
                  </p>
                </>
              )}
            </section>
          )}

          {/* The step's one button with the total: pinned above the tab bar on a phone. */}
          <div ref={bar} className="co-bar">
            {/* the alert announces itself; no live region around it (it would be said twice) */}
            <div className="co-bar-msg">
              {message && (
                <p className="msg bad" role="alert">
                  {message}
                </p>
              )}
            </div>
            {barTotal !== null && (
              <p className="co-bar-fig">
                <span className="co-bar-k">Order total</span>
                <PriceFig amount={barTotal} />
                <span className="co-bar-sub">incl. GST · {unitsWord(barUnits)}</span>
              </p>
            )}
            {review ? (
              // the same yellow main button as Add to cart (owner 28-11)
              <button
                type="button"
                className={cx('btn primary co-act', busy && 'busy')}
                aria-busy={busy || undefined}
                onClick={() => void send()}
              >
                <span className="btn-label">Send order request</span>
              </button>
            ) : (
              <button
                type="submit"
                form={formId}
                className={cx('btn primary co-act', busy && 'busy')}
                aria-busy={busy || undefined}
                disabled={!pickup && addresses.length === 0}
              >
                <span className="btn-label">Continue</span>
              </button>
            )}
          </div>
        </aside>
      </div>
      <HelpCard lead="Questions about this order?" text="Call your GroNext team" />
    </section>
  );
}
