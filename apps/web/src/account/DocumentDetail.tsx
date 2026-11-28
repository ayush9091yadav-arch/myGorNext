import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  buyAgainUnits,
  can,
  CatalogueHome,
  deliveryChip,
  deliveryProgress,
  dispatchFacts,
  dispatchNote,
  DOCUMENT_TITLES,
  DocumentDetailResponse,
  documentHeading,
  documentMeta,
  formatPhone,
  helpCards,
  istToday,
  lineFacts,
  mergePicks,
  openItemOf,
  orderErrorText,
  OutstandingResponse,
  paymentFacts,
  paymentStatus,
  productPath,
  ProductResponse,
  reportPrefill,
  shipmentHead,
  shipToTitle,
  SimilarResponse,
  summaryRows,
  TeamResponse,
  teamCardLabel,
  type DocumentLine,
  type DocumentRow,
  type InvoiceDelivery,
  type RelatedDocument,
  modelText,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { ProductCarousel } from '../catalogue/Carousel';
import { listHash, photoSrc, useCatalogueQuery } from '../catalogue/useCatalogue';
import { BuyAgainButton } from '../orders/BuyAgain';
import { addToCart, useOrdering } from '../orders/cart';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, canShareFiles, shareFile } from './download';
import { formatAmount, formatDmy } from './format';
import { Icon } from './icons';
import { Report } from './Report';
import { useWide } from './SiteChrome';
import { TypeChip, cx } from './ui';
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
 * "Track delivery" (owner 27-11, Amazon's Track package): the four-stage bar Invoiced →
 * Dispatched → Out for delivery → Delivered (stages not reached in grey, never with a date,
 * Ruling 351) and every dispatch fact SAP and Xcelerate hold. The heading above it already says
 * the stage reached, so this block has none.
 */
export function DeliveryTrack({
  id,
  date,
  delivery,
}: {
  id?: string;
  date: string;
  delivery: InvoiceDelivery;
}) {
  const p = deliveryProgress(date, delivery);
  const facts = dispatchFacts(delivery);
  const note = dispatchNote(delivery);
  return (
    <div id={id} className={cx('dd-track', facts.length > 0 && 'has-facts')}>
      <div>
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
      </div>
      {facts.length > 0 && (
        <div className="dd-facts">
          <h3 className="dd-sub">Dispatch details</h3>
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
    </div>
  );
}

/** A product photo from the catalogue, or a neutral box when the item has none. */
function Thumb({ photoId }: { photoId: string | null | undefined }) {
  return (
    <span className="dd-thumb">
      {photoId ? (
        <img src={photoSrc(photoId, 'thumb')} alt="" loading="lazy" width={96} height={96} />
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
        <Icon name="repeat" size={16} />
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

/**
 * "Buy all again" (Ruling 406): every line of the invoice still in the catalogue into the cart
 * with one server call; the answer says what was added and what is no longer listed.
 */
function BuyAll({ documentId, lines }: { documentId: string; lines: readonly DocumentLine[] }) {
  const n = lines.filter((l) => l.productId !== null && buyAgainUnits(l.units) !== null).length;
  if (n < 2) return null;
  return (
    <BuyAgainButton
      body={{ documentId }}
      look="dd"
      label={`Buy all ${n} again`}
      className="dd-buy-all"
    />
  );
}

/**
 * One product line as Amazon's item row: the photo, the name as a teal link, the model and item
 * code, units × rate and the GST line, the line's total on the right, and the yellow "Buy it
 * again" under it. The amounts are as on the invoice (GST included in the total).
 */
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
  const code = [modelText(line.model) ? `Model ${modelText(line.model)}` : null, line.itemCode]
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
        {/* a phone: the total under the facts, so the name keeps the row's width */}
        <span className="dd-line-total is-phone">{formatAmount(line.lineTotal)}</span>
        {mayBuy && <BuyAgain line={line} />}
      </div>
      <span className="dd-line-total is-wide">{formatAmount(line.lineTotal)}</span>
    </li>
  );
}

/**
 * One section of the first box (Delivered to, Payment, the summary). On a computer it is a
 * column, always open. On a phone it is Amazon's list row: the title, one line of what is in it
 * and a chevron; a tap opens it. `open` sections (Payment) stay open on a phone too.
 */
export function BoxSection({
  title,
  glance,
  open: always = false,
  className,
  children,
}: {
  title: string;
  /** What the closed row says on a phone ("Digital World (Bardoli)", "Grand total ₹1,23,522"). */
  glance?: string;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const id = useId();
  const fold = !wide && !always;
  const shown = !fold || open;
  return (
    <section className={cx('dd-sec', className, fold && 'is-fold')} aria-labelledby={`${id}-t`}>
      <h2 className="dd-sec-title">
        {fold ? (
          <button
            type="button"
            className="dd-sec-row"
            aria-expanded={open}
            aria-controls={`${id}-b`}
            onClick={() => setOpen((o) => !o)}
          >
            <span className="dd-sec-lead">
              <span id={`${id}-t`}>{title}</span>
              {glance && !open && <span className="dd-sec-glance">{glance}</span>}
            </span>
            <Icon name="chevron" size={18} className={cx('dd-sec-chev', open && 'is-open')} />
          </button>
        ) : (
          <span id={`${id}-t`}>{title}</span>
        )}
      </h2>
      <div id={`${id}-b`} className="dd-sec-body" hidden={!shown}>
        {children}
      </div>
    </section>
  );
}

/** Amazon's teal "Invoice ▾": View PDF, Download PDF and, where the browser can, Share. */
function DocMenu({
  label,
  onView,
  onDownload,
  shareable,
  onShare,
  busy,
}: {
  label: string;
  onView: () => void;
  onDownload: () => void;
  shareable: boolean;
  onShare: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const pick = (fn: () => void) => () => {
    if (ref.current) ref.current.open = false;
    fn();
  };
  return (
    <details ref={ref} className="dd-inv">
      <summary className="dd-inv-sum">
        {label}
        <Icon name="down" size={14} />
      </summary>
      <ul className="dd-inv-menu">
        <li>
          <button type="button" onClick={pick(onView)}>
            View PDF
          </button>
        </li>
        <li>
          <button type="button" disabled={busy} onClick={pick(onDownload)}>
            Download PDF
          </button>
        </li>
        {shareable && (
          <li>
            <button type="button" disabled={busy} onClick={pick(onShare)}>
              Share
            </button>
          </li>
        )}
      </ul>
    </details>
  );
}

/**
 * The categories of the document's items, from the catalogue (the first three products): which
 * GroNext desk to call. Empty while loading, for items not in the catalogue, or when `on` is off.
 */
function useLineCategories(lines: readonly DocumentLine[], on: boolean) {
  const ids = [...new Set(lines.map((l) => l.productId).filter((x): x is string => !!x))];
  const path = (i: number) => (on && ids[i] ? productPath(ids[i]) : null);
  const a = useCatalogueQuery(path(0), ProductResponse);
  const b = useCatalogueQuery(path(1), ProductResponse);
  const c = useCatalogueQuery(path(2), ProductResponse);
  return [a, b, c].map((q) => (q.state === 'ok' ? q.data?.category : undefined));
}

/**
 * The bands under the page (owner 27-11: "no empty grey screen"): Buy it again (the firm's past
 * purchases), Related to items in this document (the catalogue's similar products to its lines)
 * and New launches. Catalogue cards only: the final price incl. GST for price roles, nothing more.
 */
function DocCarousels({ lines, title }: { lines: readonly DocumentLine[]; title: string }) {
  const home = useCatalogueQuery('/catalogue/home', CatalogueHome);
  const h = home.state === 'ok' ? home.data : undefined;
  const ids = [...new Set(lines.map((l) => l.productId).filter((x): x is string => !!x))];
  const sim = (id: string | undefined) => (id ? `/catalogue/products/${id}/similar` : null);
  const s1 = useCatalogueQuery(sim(ids[0]), SimilarResponse);
  const s2 = useCatalogueQuery(sim(ids[1]), SimilarResponse);
  const s3 = useCatalogueQuery(sim(ids[2]), SimilarResponse);
  const again = h?.boughtBefore ?? [];
  const related = mergePicks(
    [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : [])),
    ids,
  );
  const fresh = h?.newLaunches ?? [];
  return (
    <div className="dd-rails">
      <ProductCarousel
        id="dd-again"
        title="Buy it again"
        items={again}
        href="#bought"
        linkLabel="View all and manage"
        showLastBought
      />
      <ProductCarousel
        id="dd-related"
        title={`Related to items in this ${title.toLowerCase()}`}
        items={related}
      />
      <ProductCarousel
        id="dd-new"
        title="New launches"
        items={fresh}
        href={listHash({ sort: 'newest' })}
      />
    </div>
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
 * A document's detail (Rulings 345, 346, 351; owner 27-11-2026 "look at amazon"), laid out as
 * Amazon's Order Details on one white page: the breadcrumb, "Invoice details" with the date and
 * number and a teal "Invoice ▾"; one box of Delivered to | Payment | the summary; a second box
 * headed by the stage reached ("Delivered 21 November"), the items with photos and "Buy it
 * again", and a column of equal pills (Track delivery, the PDF, Report a problem, the desk);
 * related documents; then catalogue bands. The lines, totals, address and related documents are
 * read for the roles that may open the PDF; a viewer sees the payment and the delivery.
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
  /** The page the first crumb returns to (Documents, Outstanding or Home). */
  backLabel?: string;
}) {
  // A related document opens over this one; its crumb returns to it.
  const [stack, setStack] = useState<DocumentRow[]>([row]);
  const [reporting, setReporting] = useState(false);
  // Ruling 401: the PDF shown on this page, in the shared file viewer.
  const [viewing, setViewing] = useState<string | null>(null);
  const [shareMsg, setShareMsg] = useState('');
  const [sharing, setSharing] = useState(false);
  const [shareable] = useState(canShareFiles);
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
  const lines = d?.lines ?? [];
  const cats = useLineCategories(lines, mayShop);
  const delivery = doc.code === 'IN' && !doc.cancelled ? doc.delivery : null;
  const today = istToday(new Date());
  const title = useRef<HTMLHeadingElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!reporting) title.current?.focus();
  }, [current.id, reporting]);

  const kind = TITLE[doc.code];
  const docTitle = `${kind} ${doc.number}`;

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
  const status = paymentStatus(pay.badge);
  const invoice = doc.code === 'IN';
  // the box shows what is due; the amount itself is the summary's Grand total
  const payRows = pay.rows.filter((r) => !(invoice && d?.totals && r.label === 'Invoice amount'));
  const mayBuy = ordering.place && invoice && !doc.cancelled;
  const buyable = mayBuy && lines.some((l) => l.productId !== null);
  const mayReport = can(me.role, 'issues.report');
  const cards = helpCards(team.state === 'ok' ? (team.data?.home ?? []) : [], cats);
  const pdf = mayPdf && doc.pdf;
  const head = delivery ? shipmentHead(doc.date, delivery) : null;
  const totals = d?.totals ? summaryRows(d.totals) : [];
  const grand = totals.at(-1);

  const showing = viewing === doc.id;
  const view = () => {
    setViewing(showing ? null : doc.id);
    if (!showing)
      requestAnimationFrame(() => viewerRef.current?.scrollIntoView?.({ block: 'start' }));
  };
  const share = async () => {
    if (sharing) return;
    setSharing(true);
    setShareMsg('');
    const r = await shareFile(
      `/documents/${doc.id}/pdf`,
      `${doc.code}-${doc.number}.pdf`,
      'application/pdf',
      `${docTitle} PDF`,
    ).catch(() => 'failed' as const);
    if (r === 'rate_limited') setShareMsg(TOO_MANY_DOWNLOADS);
    else if (r === 'failed') setShareMsg(DOWNLOAD_FAILED);
    setSharing(false);
  };

  // the trail: the page it came from, any document it was opened from, this one
  const crumbs = (
    <nav className="dd-crumbs" aria-label="Breadcrumb">
      <ol>
        <li>
          <button type="button" onClick={onBack}>
            {backLabel}
          </button>
        </li>
        {stack.slice(0, -1).map((s, i) => (
          <li key={`${i}-${s.id}`}>
            <Icon name="chevron" size={14} className="dd-crumb-sep" />
            <button type="button" onClick={() => setStack((all) => all.slice(0, i + 1))}>
              {`${TITLE[s.code]} ${s.number}`}
            </button>
          </li>
        ))}
        <li aria-current="page">
          <Icon name="chevron" size={14} className="dd-crumb-sep" />
          <span>{docTitle}</span>
        </li>
      </ol>
    </nav>
  );

  const pills = (
    <aside className="dd-pills" aria-label="Actions">
      {/* owner 28-11 ("buttons looking out of place"): the PDF pair side by side, then the help
          as one list of links like Amazon's "Need help?" */}
      {pdf && (
        <div className="dd-pdf2">
          <button
            type="button"
            className="dd-pill"
            aria-expanded={showing}
            aria-controls="dd-viewer"
            onClick={view}
          >
            {showing ? 'Hide PDF' : 'View PDF'}
          </button>
          <button
            type="button"
            className="dd-pill"
            aria-busy={busy ? 'true' : undefined}
            disabled={busy}
            onClick={() => onDownload(doc)}
          >
            Download PDF
          </button>
        </div>
      )}
      {(mayReport || cards.length > 0) && (
        <div className="dd-help">
          <h2 className="dd-help-h">Need help?</h2>
          <ul className="dd-help-list">
            {mayReport && (
              <li>
                <button type="button" className="dd-help-row" onClick={() => setReporting(true)}>
                  <Icon name="alert" size={20} />
                  <span>{`Report a problem with this ${kind.toLowerCase()}`}</span>
                  <Icon name="chevron" size={14} className="dd-help-go" />
                </button>
              </li>
            )}
            {cards.map((c) => (
              <li key={c.name + c.line.phone}>
                <a
                  className="dd-help-row"
                  href={`tel:${c.line.phone}`}
                  aria-label={`Call ${c.name}, ${teamCardLabel(c)}, ${formatPhone(c.line.phone)}`}
                >
                  <Icon name="phone" size={20} />
                  <span>
                    {`Call ${c.name}`}
                    <small>{`${teamCardLabel(c)} · ${formatPhone(c.line.phone)}`}</small>
                  </span>
                  <Icon name="chevron" size={14} className="dd-help-go" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );

  return (
    <section className="page doc-detail" aria-labelledby="t-doc">
      <div className="dd-page">
        {crumbs}
        <h1 id="t-doc" className="dd-h1" tabIndex={-1} ref={title}>
          {documentHeading(doc.code)}
        </h1>
        <div className="dd-meta">
          <p className="dd-meta-line">
            {documentMeta(doc).map((m, i) => (
              <span key={m} className="dd-meta-part">
                {i > 0 && (
                  <span className="dd-meta-bar" aria-hidden="true">
                    |
                  </span>
                )}
                {m}
              </span>
            ))}
          </p>
          {pdf && (
            <DocMenu
              label={kind}
              onView={view}
              onDownload={() => onDownload(doc)}
              shareable={shareable}
              onShare={() => void share()}
              busy={busy || sharing}
            />
          )}
        </div>
        {shareMsg && (
          <p className="msg bad" role="alert">
            {shareMsg}
          </p>
        )}

        {showing && (
          <section
            className="dd-viewer"
            id="dd-viewer"
            ref={viewerRef}
            aria-label={`${docTitle} PDF`}
          >
            <FileViewer
              title={`${docTitle} PDF`}
              type="pdf"
              viewPath={`/documents/${doc.id}/pdf?as=view`}
              downloadPath={`/documents/${doc.id}/pdf`}
              fileName={`${doc.code}-${doc.number}.pdf`}
            />
          </section>
        )}
        {mayPdf && <AccountNotice q={q} />}

        <div className="dd-box dd-box-top">
          <div className="dd-cols">
            {d?.shipTo && (
              <BoxSection
                title={shipToTitle(doc.code, d.shipTo.source)}
                glance={me.firm.name}
                className="dd-to"
              >
                <p className="dd-firm">{me.firm.name}</p>
                <address className="dd-address">
                  {d.shipTo.lines.map((l, i) => (
                    <span key={i}>{l}</span>
                  ))}
                </address>
                {d.shipTo.source === 'default' && (
                  <p className="dd-note">Your default address in SAP.</p>
                )}
              </BoxSection>
            )}
            <BoxSection title={pay.title} open className="dd-pay">
              <dl className="dd-rows">
                {payRows.map((r) => (
                  <div key={r.label} className={cx('dd-row', r.strong && 'strong')}>
                    <dt>{r.label}</dt>
                    <dd>{r.value}</dd>
                  </div>
                ))}
              </dl>
              {!doc.cancelled && (
                <p className={cx('dd-pay-status', `is-${status.tone}`)}>{status.text}</p>
              )}
              {os.state === 'ok' && invoice && open && (
                <a className="dd-link" href="#outstanding">
                  See Outstanding
                </a>
              )}
            </BoxSection>
            {grand && (
              <BoxSection
                title={`${kind} summary`}
                glance={`${grand.label} ${grand.value}`}
                className="dd-sumsec"
              >
                <dl className="dd-rows">
                  {totals.map((r) => (
                    <div key={r.label} className={cx('dd-row', r.strong && 'strong')}>
                      <dt>{r.label}</dt>
                      <dd>{r.value}</dd>
                    </div>
                  ))}
                </dl>
              </BoxSection>
            )}
          </div>
        </div>

        <section className="dd-box dd-ship" aria-labelledby="dd-ship-h">
          <div className="dd-ship-main">
            {doc.cancelled ? (
              <>
                <h2 id="dd-ship-h" className="dd-ship-h is-waiting">
                  Cancelled
                </h2>
                <p className="dd-ship-note">This document was cancelled in SAP. It is not due.</p>
              </>
            ) : head ? (
              <>
                <h2 id="dd-ship-h" className={cx('dd-ship-h', `is-${head.tone}`)}>
                  {head.title}
                </h2>
                <p className="dd-ship-note">{head.note}</p>
              </>
            ) : (
              <h2 id="dd-ship-h" className="dd-ship-h">
                {lines.length === 1 ? '1 item' : lines.length > 1 ? `${lines.length} items` : kind}
              </h2>
            )}
            {/* owner 28-11: the delivery status is always shown, no Track button */}
            {delivery && <DeliveryTrack id="dd-track" date={doc.date} delivery={delivery} />}
            {lines.length > 0 ? (
              <ul className="dd-lines" aria-label="Items">
                {lines.map((l, i) => (
                  <LineItem
                    key={`${i}-${l.itemCode ?? ''}`}
                    line={l}
                    mayShop={mayShop}
                    mayBuy={mayBuy}
                  />
                ))}
              </ul>
            ) : d ? (
              <p className="dd-note">
                Item details for this document will show after the next update.
              </p>
            ) : null}
            {buyable && <BuyAll documentId={doc.id} lines={lines} />}
          </div>
          {pills}
        </section>

        {d?.related && d.related.length > 0 && (
          <section className="dd-box dd-related" aria-labelledby="dd-rel">
            <h2 id="dd-rel" className="dd-sec-title">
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
      </div>
      {mayShop && <DocCarousels lines={lines} title={kind} />}
    </section>
  );
}
