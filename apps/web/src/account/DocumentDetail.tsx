import { useEffect, useRef } from 'react';
import {
  deliveryChip,
  deliverySteps,
  dispatchDetails,
  DocumentDetailResponse,
  istToday,
  lineFacts,
  statusBadge,
  totalsRows,
  type DocumentLine,
  type DocumentRow,
  type InvoiceDelivery,
} from '@mygronext/shared';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDmy } from './format';
import { Icon } from './icons';
import { StatusBadge, TypeChip, cx } from './ui';
import { useAccountQuery } from './useAccountQuery';

const TITLE: Readonly<Record<DocumentRow['code'], string>> = {
  IN: 'Invoice',
  CN: 'Credit note',
  GR: 'Goods return',
};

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

/** The timeline and the "Dispatch details" block of an invoice (Ruling 345). */
export function DeliveryBlock({ date, delivery }: { date: string; delivery: InvoiceDelivery }) {
  const steps = deliverySteps(date, delivery);
  const facts = dispatchDetails(delivery);
  return (
    <section className="card dd-card" aria-labelledby="dd-delivery">
      <h2 id="dd-delivery" className="card-title">
        Delivery
      </h2>
      <ol className="dd-steps">
        {steps.map((s, i) => (
          <li key={s.label} className={cx('dd-step', i === steps.length - 1 && 'now')}>
            <span className="dd-step-label">{s.label}</span>
            {s.on && <span className="dd-step-on">{s.on}</span>}
            {s.note && <span className="dd-step-note">{s.note}</span>}
          </li>
        ))}
      </ol>
      {steps.length === 1 && (
        <p className="dd-note">Dispatch details show here once the goods leave our warehouse.</p>
      )}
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
    </section>
  );
}

/** One product line, Amazon order-detail style; the name links to the product when it can. */
export function LineItem({ line, mayShop }: { line: DocumentLine; mayShop: boolean }) {
  const f = lineFacts(line);
  const code = [line.model ? `Model ${line.model}` : null, line.itemCode]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="dd-line">
      <div className="dd-line-top">
        {mayShop && line.productId ? (
          <a className="dd-line-name link" href={`#product/${line.productId}`}>
            {line.name}
          </a>
        ) : (
          <span className="dd-line-name">{line.name}</span>
        )}
        <span className="dd-line-total">{formatAmount(line.lineTotal)}</span>
      </div>
      {code && <span className="dd-line-code">{code}</span>}
      <span className="dd-line-price">{f.price}</span>
      <span className="dd-line-gst">{f.gst}</span>
    </li>
  );
}

/**
 * A document's detail (Rulings 345, 346): summary, delivery timeline and dispatch details of an
 * invoice, the product lines and the totals. The lines are read for the roles that may open the
 * PDF; a viewer sees the summary and the delivery.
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
  /** The page the back button returns to (Documents, or the Ledger: Ruling 349). */
  backLabel?: string;
}) {
  const q = useAccountQuery(mayPdf ? `/documents/${row.id}` : null, DocumentDetailResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const doc = d?.document ?? row;
  const delivery = doc.code === 'IN' && !doc.cancelled ? doc.delivery : null;
  const today = istToday(new Date());
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <section className="page doc-detail" aria-labelledby="t-doc">
      <div className="page-head">
        <button type="button" className="dd-back" onClick={onBack}>
          <Icon name="chevron" size={16} className="flip" />
          {backLabel}
        </button>
        <h1 id="t-doc" className="page-title" tabIndex={-1} ref={title}>
          <TypeChip code={doc.code} /> {`${TITLE[doc.code]} ${doc.number}`}
        </h1>
        <p className="dd-sum">
          <span>{formatDmy(doc.date)}</span>
          {doc.code === 'IN' && doc.dueOn && <span>Due {formatDmy(doc.dueOn)}</span>}
          <StatusBadge badge={statusBadge(doc.status, doc.dueOn, today)} />
          <strong className="dd-total">{formatAmount(doc.total)}</strong>
        </p>
        {mayPdf && doc.pdf && (
          <button
            type="button"
            className="pdf-btn"
            aria-busy={busy ? 'true' : undefined}
            disabled={busy}
            onClick={() => onDownload(doc)}
          >
            <Icon name="download" size={18} />
            Download PDF
          </button>
        )}
      </div>
      <div className="dd-grid">
        {delivery && <DeliveryBlock date={doc.date} delivery={delivery} />}
        {mayPdf && <AccountNotice q={q} />}
        {d && d.lines.length > 0 && (
          <section className="card dd-card" aria-labelledby="dd-items">
            <h2 id="dd-items" className="card-title">
              {d.lines.length === 1 ? '1 item' : `${d.lines.length} items`}
            </h2>
            <ul className="dd-lines">
              {d.lines.map((l, i) => (
                <LineItem key={`${i}-${l.itemCode ?? ''}`} line={l} mayShop={mayShop} />
              ))}
            </ul>
          </section>
        )}
        {d?.totals && (
          <section className="card dd-card" aria-labelledby="dd-totals">
            <h2 id="dd-totals" className="card-title">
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
        {d && d.lines.length === 0 && (
          <p className="dd-note">Item details for this document will show after the next update.</p>
        )}
      </div>
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}
