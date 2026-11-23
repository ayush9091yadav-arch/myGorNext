import { useEffect, useRef, useState } from 'react';
import {
  buyAgainUnits,
  can,
  deliveryChip,
  deliveryProgress,
  dispatchFacts,
  dispatchNote,
  DOCUMENT_TITLES,
  DocumentDetailResponse,
  formatPhone,
  istToday,
  lineFacts,
  openItemOf,
  orderErrorText,
  OutstandingResponse,
  paymentFacts,
  reportPrefill,
  statusBadge,
  TeamResponse,
  teamCardLabel,
  totalsRows,
  type DocumentLine,
  type DocumentRow,
  type InvoiceDelivery,
  type RelatedDocument,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { photoSrc } from '../catalogue/useCatalogue';
import { addToCart, useOrdering } from '../orders/cart';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDmy } from './format';
import { Icon } from './icons';
import { Report } from './Report';
import { StatusBadge, TypeChip, cx } from './ui';
import { useAccountQuery } from './useAccountQuery';
import { FileViewer } from './FileViewer';
import { useUsageView } from '../usage';

const TITLE = DOCUMENT_TITLES;

/** The short delivery chip on an invoice row (Ruling 345); nothing before dispatch. */
export function DeliveryChip({ delivery }: { delivery: InvoiceDelivery | null | undefined }) {
  const chip = deliveryChip(delivery);
  if (!chip) return null;
  return (
    <span className={cx('dlv-chip', chip.tone === 'paid' && 'done')}>
      <Icon name="truck" size={16} />
      {chip.text}
    </span>
  );
}

/**
 * The status band of an invoice (Ruling 351, Amazon order-details style): a big headline
 * ("Delivered 05-11-2026"), a horizontal bar Invoiced → Dispatched → Out for delivery →
 * Delivered (stages not reached in grey, never with a date), and beside it every dispatch fact
 * SAP and Xcelerate hold. With only a delivered day there is no facts block: the headline says it.
 */
export function DeliveryBlock({ date, delivery }: { date: string; delivery: InvoiceDelivery }) {
  const p = deliveryProgress(date, delivery);
  const facts = dispatchFacts(delivery);
  const note = dispatchNote(delivery);
  return (
    <section
      className={cx('card dd-status', facts.length > 0 && 'has-facts')}
      aria-labelledby="dd-delivery"
    >
      <div className="dd-status-main">
        <h2 id="dd-delivery" className={cx('dd-headline', `is-${p.tone}`)}>
          <Icon name={p.tone === 'done' ? 'check' : 'truck'} size={22} />
          {p.headline}
        </h2>
        <ol className="dd-bar" aria-label="Delivery progress">
          {p.stages.map((s, i) => (
            <li
              key={s.label}
              className={cx('dd-stage', s.reached && 'reached', i === p.at && 'now')}
              aria-current={i === p.at ? 'step' : undefined}
            >
              <span className="dd-dot" aria-hidden="true" />
              <span className="dd-stage-label">
                {s.label}
                {!s.reached && <span className="sr-only"> (not yet)</span>}
              </span>
              {s.on && <span className="dd-stage-on">{s.on}</span>}
            </li>
          ))}
        </ol>
        {note && <p className="dd-note">{note}</p>}
        {p.at === 0 && (
          <p className="dd-note">Dispatch details show here once the goods leave our warehouse.</p>
        )}
      </div>
      {facts.length > 0 && (
        <div className="dd-facts" aria-labelledby="dd-dispatch">
          <h3 id="dd-dispatch" className="dd-sub">
            Dispatch details
          </h3>
          <dl>
            {facts.map((f) => (
              <div key={f.label} className="dd-fact">
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}

/** A product photo from the catalogue, or a neutral box when the item has none. */
function Thumb({ photoId }: { photoId: string | null | undefined }) {
  return (
    <span className="dd-thumb">
      {photoId ? (
        <img src={photoSrc(photoId, 'thumb')} alt="" loading="lazy" width={72} height={72} />
      ) : (
        <Icon name="box" size={28} />
      )}
    </span>
  );
}

/** "Buy it again" for one invoice line: the same units into the cart (Ruling 351). */
function BuyAgain({ line }: { line: DocumentLine }) {
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const units = buyAgainUnits(line.units);
  if (line.productId === null || units === null) return null;
  const id = line.productId;
  async function add() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const cart = await addToCart(firmId, id, units ?? 1);
      const n = cart.lines.find((l) => l.product.id === id)?.units ?? units;
      setMsg({ ok: true, text: `${n} in your cart` });
    } catch (err) {
      setMsg({ ok: false, text: orderErrorText(err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dd-buy">
      <button
        type="button"
        className="dd-btn gold"
        aria-busy={busy ? 'true' : undefined}
        disabled={busy}
        aria-label={`Buy ${line.name} again`}
        onClick={() => void add()}
      >
        <Icon name="cart" size={18} />
        Buy it again
      </button>
      <span aria-live="polite">
        {msg && (
          <span className={cx('dd-buy-msg', !msg.ok && 'bad')} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
            {msg.ok && (
              <>
                {' · '}
                <a href="#cart">Go to cart</a>
              </>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

/** "Buy all again": every line still in the catalogue into the cart, one after another. */
function BuyAll({ lines }: { lines: readonly DocumentLine[] }) {
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const todo = lines.flatMap((l) => {
    const u = buyAgainUnits(l.units);
    return l.productId !== null && u !== null ? [{ id: l.productId, units: u }] : [];
  });
  if (todo.length < 2) return null;
  async function add() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    let added = 0;
    let error: string | null = null;
    for (const t of todo) {
      try {
        await addToCart(firmId, t.id, t.units);
        added += 1;
      } catch (err) {
        error = orderErrorText(err instanceof ApiError ? err.code : undefined);
      }
    }
    setMsg(
      error === null
        ? { ok: true, text: `${added} products added to your cart` }
        : { ok: added > 0, text: `${added} of ${todo.length} added. ${error}` },
    );
    setBusy(false);
  }
  return (
    <>
      <button
        type="button"
        className="dd-btn gold"
        aria-busy={busy ? 'true' : undefined}
        disabled={busy}
        onClick={() => void add()}
      >
        <Icon name="cart" size={18} />
        {`Buy all ${todo.length} again`}
      </button>
      <span aria-live="polite">
        {msg && (
          <span className={cx('dd-buy-msg', !msg.ok && 'bad')} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </span>
        )}
      </span>
    </>
  );
}

/** One product line as an Amazon shipment row: photo, name (a link), facts and its total. */
export function LineItem({
  line,
  mayShop,
  mayBuy = false,
}: {
  line: DocumentLine;
  mayShop: boolean;
  mayBuy?: boolean;
}) {
  const f = lineFacts(line);
  const code = [line.model ? `Model ${line.model}` : null, line.itemCode]
    .filter(Boolean)
    .join(' · ');
  const link = mayShop && line.productId !== null;
  return (
    <li className="dd-line">
      {link ? (
        <a href={`#product/${line.productId}`} tabIndex={-1} aria-hidden="true">
          <Thumb photoId={line.photoId} />
        </a>
      ) : (
        <Thumb photoId={line.photoId} />
      )}
      <div className="dd-line-body">
        {link ? (
          <a className="dd-line-name link" href={`#product/${line.productId}`}>
            {line.name}
          </a>
        ) : (
          <span className="dd-line-name">{line.name}</span>
        )}
        {code && <span className="dd-line-code">{code}</span>}
        <span className="dd-line-price">{f.price}</span>
        <span className="dd-line-gst">{f.gst}</span>
        {mayBuy && <BuyAgain line={line} />}
      </div>
      <span className="dd-line-total">{formatAmount(line.lineTotal)}</span>
    </li>
  );
}

/** A placeholder row for a related document until its own detail loads. */
const rowOf = (r: RelatedDocument): DocumentRow => ({
  id: r.id,
  code: r.code,
  number: r.number,
  date: r.date,
  dueOn: null,
  total: r.total,
  cancelled: r.cancelled,
  pdf: false,
  status: r.cancelled ? 'cancelled' : r.code === 'IN' ? 'due' : 'credit',
});

/**
 * A document's detail (Rulings 345, 346, 351), Amazon "Order details" style: the status band
 * with the delivery bar and dispatch facts; a row of Delivered to, Payment and Summary; the items
 * with photos and "Buy it again"; the actions (PDF, report a problem, call); related documents.
 * The lines, totals, address and related documents are read for the roles that may open the PDF;
 * a viewer sees the summary, the payment and the delivery.
 */
export function DocumentDetail({
  row,
  mayPdf,
  mayShop,
  onBack,
  onDownload,
  busy,
  backLabel = 'Documents',
}: {
  row: DocumentRow;
  mayPdf: boolean;
  mayShop: boolean;
  onBack: () => void;
  onDownload: (d: DocumentRow) => void;
  busy: boolean;
  /** The page the back button returns to (Documents, Outstanding or Home). */
  backLabel?: string;
}) {
  // A related document opens over this one; Back returns to it.
  const [stack, setStack] = useState<DocumentRow[]>([row]);
  const [reporting, setReporting] = useState(false);
  // Ruling 401: the PDF shown on this page, in the shared file viewer.
  const [viewing, setViewing] = useState<string | null>(null);
  const current = stack.at(-1) ?? row;
  useUsageView('document_view', current.id);
  const me = useMe();
  const ordering = useOrdering();
  const q = useAccountQuery(mayPdf ? `/documents/${current.id}` : null, DocumentDetailResponse);
  const os = useAccountQuery(
    can(me.role, 'credit.view') ? '/account/outstanding' : null,
    OutstandingResponse,
  );
  const team = useAccountQuery(can(me.role, 'team.view') ? '/team' : null, TeamResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const doc = d?.document ?? current;
  const delivery = doc.code === 'IN' && !doc.cancelled ? doc.delivery : null;
  const today = istToday(new Date());
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!reporting) title.current?.focus();
  }, [current.id, reporting]);

  const docTitle = `${TITLE[doc.code]} ${doc.number}`;
  const back = () => (stack.length > 1 ? setStack((s) => s.slice(0, -1)) : onBack());
  const prev = stack.at(-2);
  const backText = prev ? `${TITLE[prev.code]} ${prev.number}` : backLabel;

  if (reporting)
    return (
      <Report
        initialText={reportPrefill(doc)}
        onBack={() => setReporting(false)}
        backLabel={docTitle}
      />
    );

  const open = os.state === 'ok' ? openItemOf(os.data?.items ?? [], doc) : undefined;
  const pay = paymentFacts(doc, open, today);
  const mayBuy = ordering.place && doc.code === 'IN' && !doc.cancelled;
  const buyable = mayBuy && (d?.lines.some((l) => l.productId !== null) ?? false);
  const mayReport = can(me.role, 'issues.report');
  const cards = team.state === 'ok' ? (team.data?.home ?? []) : [];

  const showing = viewing === doc.id;
  const viewButton = mayPdf && doc.pdf && (
    <button
      type="button"
      className="dd-btn primary"
      aria-expanded={showing}
      aria-controls="dd-viewer"
      onClick={() => setViewing(showing ? null : doc.id)}
    >
      <Icon name="documents" size={18} />
      {showing ? 'Hide PDF' : 'View PDF'}
    </button>
  );
  const viewer = showing && (
    <section className="card dd-viewer" id="dd-viewer" aria-label={`${docTitle} PDF`}>
      <FileViewer
        title={`${docTitle} PDF`}
        type="pdf"
        viewPath={`/documents/${doc.id}/pdf?as=view`}
        downloadPath={`/documents/${doc.id}/pdf`}
        fileName={`${doc.code}-${doc.number}.pdf`}
      />
    </section>
  );
  const pdfButton = mayPdf && doc.pdf && (
    <button
      type="button"
      className="dd-btn"
      aria-busy={busy ? 'true' : undefined}
      disabled={busy}
      onClick={() => onDownload(doc)}
    >
      <Icon name="download" size={18} />
      Download PDF
    </button>
  );

  const hasItems = d !== undefined && d.lines.length > 0;
  const actions = (
    <aside className={cx('card dd-actions', !hasItems && 'dd-box')} aria-label="Actions">
      {viewButton}
      {pdfButton}
      {buyable && d && <BuyAll lines={d.lines} />}
      {buyable && (
        <a className="dd-btn" href="#cart">
          <Icon name="cart" size={18} />
          Go to cart
        </a>
      )}
      {mayReport && (
        <button type="button" className="dd-btn" onClick={() => setReporting(true)}>
          <Icon name="help" size={18} />
          {`Report a problem with this ${TITLE[doc.code].toLowerCase()}`}
        </button>
      )}
      {cards.map((c) => (
        <a key={c.name + c.line.phone} className="dd-btn call" href={`tel:${c.line.phone}`}>
          <Icon name="phone" size={18} />
          <span>
            {`Call ${c.name}`}
            <small>{`${teamCardLabel(c)} · ${formatPhone(c.line.phone)}`}</small>
          </span>
        </a>
      ))}
    </aside>
  );

  return (
    <section className="page doc-detail" aria-labelledby="t-doc">
      <div className="page-head dd-head">
        <button type="button" className="dd-back" onClick={back}>
          <Icon name="chevron" size={16} className="flip" />
          {backText}
        </button>
        <div className="dd-head-row">
          <div>
            <h1 id="t-doc" className="page-title" tabIndex={-1} ref={title}>
              <TypeChip code={doc.code} /> {docTitle}
            </h1>
            <p className="dd-sum">
              <span>Dated {formatDmy(doc.date)}</span>
              {doc.code === 'IN' && doc.dueOn && <span>Due {formatDmy(doc.dueOn)}</span>}
              <StatusBadge badge={statusBadge(doc.status, doc.dueOn, today)} />
            </p>
          </div>
          <div className="dd-head-end">
            <strong className="dd-total">{formatAmount(doc.total)}</strong>
            {viewButton && <span className="dd-head-pdf">{viewButton}</span>}
          </div>
        </div>
      </div>

      {viewer}
      {delivery && <DeliveryBlock date={doc.date} delivery={delivery} />}
      {doc.cancelled && (
        <section className="card dd-status" aria-labelledby="dd-cancelled">
          <h2 id="dd-cancelled" className="dd-headline is-waiting">
            Cancelled
          </h2>
          <p className="dd-note">This document was cancelled in SAP. It is not due.</p>
        </section>
      )}
      {mayPdf && <AccountNotice q={q} />}

      <div className="dd-boxes">
        {d?.shipTo && (
          <section className="card dd-box" aria-labelledby="dd-to">
            <h2 id="dd-to" className="dd-box-title">
              {doc.code === 'IN' && d.shipTo.source === 'document'
                ? 'Delivered to'
                : 'Your delivery address'}
            </h2>
            <p className="dd-firm">{me.firm.name}</p>
            <address className="dd-address">
              {d.shipTo.lines.map((l, i) => (
                <span key={i}>{l}</span>
              ))}
            </address>
            {d.shipTo.source === 'default' && (
              <p className="dd-note">Your default address in SAP.</p>
            )}
          </section>
        )}
        <section className="card dd-box" aria-labelledby="dd-pay">
          <div className="dd-box-head">
            <h2 id="dd-pay" className="dd-box-title">
              {pay.title}
            </h2>
            <StatusBadge badge={pay.badge} />
          </div>
          <dl className="dd-totals">
            {pay.rows.map((r) => (
              <div key={r.label} className={cx('bucket', r.strong && 'strong')}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
          {os.state === 'ok' && doc.code === 'IN' && open && (
            <a className="dd-more" href="#outstanding">
              See Outstanding
            </a>
          )}
        </section>
        {d?.totals && (
          <section className="card dd-box" aria-labelledby="dd-totals">
            <h2 id="dd-totals" className="dd-box-title">
              Summary
            </h2>
            <dl className="dd-totals">
              {totalsRows(d.totals).map((r) => (
                <div key={r.label} className={cx('bucket', r.strong && 'strong')}>
                  <dt>{r.label}</dt>
                  <dd>{r.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {!hasItems && actions}
      </div>

      <div className={cx('dd-main', !hasItems && 'no-items')}>
        {hasItems ? (
          <section className="card dd-items" aria-labelledby="dd-items">
            <h2 id="dd-items" className="card-title">
              {d.lines.length === 1 ? '1 item' : `${d.lines.length} items`}
            </h2>
            <ul className="dd-lines">
              {d.lines.map((l, i) => (
                <LineItem
                  key={`${i}-${l.itemCode ?? ''}`}
                  line={l}
                  mayShop={mayShop}
                  mayBuy={mayBuy}
                />
              ))}
            </ul>
          </section>
        ) : d ? (
          <p className="dd-note dd-pad">
            Item details for this document will show after the next update.
          </p>
        ) : null}

        {hasItems && actions}
      </div>

      {d?.related && d.related.length > 0 && (
        <section className="card dd-related" aria-labelledby="dd-rel">
          <h2 id="dd-rel" className="card-title">
            Related documents
          </h2>
          <ul>
            {d.related.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="dd-rel-row"
                  onClick={() => setStack((s) => [...s, rowOf(r)])}
                >
                  <span className="dd-rel-name">
                    <TypeChip code={r.code} /> {`${TITLE[r.code]} ${r.number}`}
                    {r.cancelled && <span className="badge badge-neutral">Cancelled</span>}
                  </span>
                  <span className="dd-rel-date">{formatDmy(r.date)}</span>
                  <span className="dd-rel-amt">{formatAmount(r.total)}</span>
                  <Icon name="chevron" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}
