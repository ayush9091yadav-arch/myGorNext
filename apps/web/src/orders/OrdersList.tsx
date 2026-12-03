import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_ORDER_PERIOD,
  ORDER_PERIODS,
  ORDER_PERIOD_LABELS,
  ORDER_STATE_NOTES,
  ORDER_TABS,
  ORDER_TAB_LABELS,
  OrderResponse,
  OrdersResponse,
  HomeRecentResponse,
  ProductsResponse,
  RECENT_PATH,
  SimilarResponse,
  branchText,
  brandSlugOf,
  can,
  filterOrders,
  mergePicks,
  orderTabCounts,
  orderedBrands,
  orderedProductIds,
  pageNumbers,
  pageOf,
  productsPath,
  rupees,
  shipToLabel,
  type OrderDetail,
  type OrderPeriod,
  type OrderSummary,
  type OrderTab,
  type ProductCard as Card,
} from '@mygronext/shared';
import { formatDmy, istParts } from '../account/format';
import { ErrorState } from '../account/EmptyState';
import { Icon } from '../account/icons';
import { Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from '../account/download';
import { ProductCarousel } from '../catalogue/Carousel';
import { Photo, ProductCard } from '../catalogue/ProductCard';
import {
  listHash,
  productHash,
  useCatalogueHome,
  useCatalogueQuery,
} from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { BuyAgainButton } from './BuyAgain';
import { byName } from './cart';
import { StateChip, orderHash } from './OrdersPages';
import './orders.css';
import './orders-v2.css';
import './orders-list.css';
import { useCallHref } from '../contact';

const day = (iso: string) => istParts(iso).date;
const unitsText = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`;
const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/** "Demo DW Owner" from "by Demo DW Owner"; the role word ("Owner") when no name is held. */
function placedByText(placedBy: string): string {
  const named = byName(placedBy).replace(/^ by /, '').trim();
  return named || placedBy.trim() || '—';
}

/** Where it goes: the ship-to's name (the firm's own name for its main address), or the branch. */
function deliverTo(d: OrderDetail | undefined, firm: string): string | null {
  if (!d) return null;
  if (d.pickup) return `Self-pickup, ${branchText(d.pickup.branchName)}`;
  if (!d.shipTo) return null;
  const label = shipToLabel(d.shipTo.name);
  return label === 'Main address' ? firm : label;
}

/** The order's invoices (IN): each downloads its PDF, or opens Documents when not synced yet. */
function useInvoiceActions(onFindDocument: (n: string) => void) {
  const mayPdf = can(useMe().role, 'documents.pdf');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const open = async (inv: OrderDetail['invoices'][number]) => {
    if (!mayPdf || inv.documentId === null) {
      onFindDocument(inv.number);
      return;
    }
    if (busy) return;
    setBusy(inv.number);
    setErr('');
    try {
      const r = await downloadPdf(`/documents/${inv.documentId}/pdf`, `IN-${inv.number}.pdf`);
      if (r === 'rate_limited') setErr(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setErr(DOWNLOAD_FAILED);
    } catch {
      setErr(DOWNLOAD_FAILED);
    } finally {
      setBusy(null);
    }
  };
  return { mayPdf, busy, err, open };
}

/** Amazon's "Invoice ▾": a small menu of the order's invoices (only once it is billed). */
function InvoiceMenu({
  invoices,
  onOpen,
  mayPdf,
}: {
  invoices: OrderDetail['invoices'];
  onOpen: (inv: OrderDetail['invoices'][number]) => void;
  mayPdf: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return (
    <details ref={ref} className="ol-inv">
      <summary className="ol-inv-sum">
        Invoice
        <Icon name="down" size={14} />
      </summary>
      <ul className="ol-inv-menu">
        {invoices.map((i) => (
          <li key={i.number}>
            <button
              type="button"
              onClick={() => {
                if (ref.current) ref.current.open = false;
                onOpen(i);
              }}
            >
              {mayPdf && i.documentId !== null ? 'Download' : 'View'} IN {i.number}
              <span className="ol-inv-date">{formatDmy(i.date)}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * One order, Amazon's "Your Orders" card (owner 27-11). Ruling 452 holds: a white card, the state
 * as a dot and words, yellow only on buttons. Wide screens: the grey header strip (Order sent,
 * Total, Deliver to, Placed by, Order # with View order details and, once billed, Invoice ▾),
 * the state with its note, each named product with its photo and a small yellow "Buy it again",
 * and the action stack on the right. Phone: one row that opens the order, Buy again under it.
 */
function OrderRow({ o, onFindDocument }: { o: OrderSummary; onFindDocument: (n: string) => void }) {
  const callHref = useCallHref();
  const me = useMe();
  // the order's own read (cached for its page): where it goes, its invoices and line numbers
  const dq = useAccountQuery(`/orders/${encodeURIComponent(o.id)}`, OrderResponse);
  const d = dq.state === 'ok' ? dq.data : undefined;
  const inv = useInvoiceActions(onFindDocument);
  const lines = o.preview ?? [];
  const photo = lines.find((l) => l.photoId)?.photoId ?? o.photos[0]?.id;
  const first = lines[0];
  const more = o.lineCount - (first ? 1 : 0);
  const rest = o.lineCount - lines.length;
  const to = deliverTo(d, me.firm.name);
  const invoices = d?.invoices ?? [];
  const lineNoOf = (name: string, productId: string | null) =>
    d?.lines.find((x) => (productId ? x.productId === productId : x.itemName === name))?.lineNo;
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
              {byName(o.placedBy) && ` ·${byName(o.placedBy)}`}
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
            <div className="ol-to">
              <dt>{o.fulfilment === 'pickup' ? 'Collect from' : 'Deliver to'}</dt>
              <dd title={to ?? undefined}>
                {to ?? (o.fulfilment === 'pickup' ? 'Self-pickup' : '…')}
              </dd>
            </div>
            <div>
              <dt>Placed by</dt>
              <dd>{placedByText(o.placedBy)}</dd>
            </div>
          </dl>
          <div className="ocard-ref">
            <span className="ocard-ref-no">Order # {o.ref}</span>
            <span className="ol-ref-links">
              <a className="ocard-ref-link" href={orderHash(o.id)}>
                View order details
              </a>
              {invoices.length > 0 && (
                <>
                  <span className="ol-bar" aria-hidden="true" />
                  <InvoiceMenu
                    invoices={invoices}
                    onOpen={(i) => void inv.open(i)}
                    mayPdf={inv.mayPdf}
                  />
                </>
              )}
            </span>
          </div>
        </div>
        <div className="ocard-body">
          <div className="ocard-main">
            <p className="ocard-state">
              <StateChip state={o.state} />
              <span className="ocard-note">{ORDER_STATE_NOTES[o.state]}</span>
            </p>
            {lines.length > 0 ? (
              <ul className="ocard-items" aria-label={`Products in ${o.ref}`}>
                {lines.map((l, i) => {
                  const lineNo = lineNoOf(l.name, l.productId);
                  return (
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
                        {lineNo !== undefined && (
                          <BuyAgainButton
                            body={{ orderId: o.id, lineNo }}
                            look="small"
                            label="Buy it again"
                            name={`Buy ${l.name} again`}
                            className="ol-item-again"
                          />
                        )}
                      </span>
                    </li>
                  );
                })}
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
            {lines.length > 0 && rest > 0 && (
              <a className="ocard-rest" href={orderHash(o.id)}>
                +{productsText(rest)} more in this order
              </a>
            )}
            {lines.length === 0 && (
              <p className="or-meta">
                {productsText(o.lineCount)} · {unitsText(o.units)}
              </p>
            )}
          </div>
          <div className="ocard-acts">
            <a className="btn primary ocard-track" href={orderHash(o.id)}>
              <span className="btn-label">Track order</span>
            </a>
            <a className="btn act ol-act" href={orderHash(o.id)}>
              View order details
            </a>
            {invoices.length > 0 && (
              <button
                type="button"
                className={cx('btn act ol-act', inv.busy && 'busy')}
                aria-busy={inv.busy ? 'true' : undefined}
                onClick={() => void inv.open(invoices[0]!)}
              >
                {inv.mayPdf && invoices[0]!.documentId !== null
                  ? 'Download invoice'
                  : 'View invoice'}
              </button>
            )}
            {callHref && (
              <a className="btn act ol-act" href={callHref}>
                Call GroNext
              </a>
            )}
            {inv.err && (
              <p className="msg bad ol-err" role="alert">
                {inv.err}
              </p>
            )}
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

/** Previous 1 2 3 Next, Amazon's pager. */
function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (n: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav className="ol-pager" aria-label="Pages of orders">
      <button
        type="button"
        className="ol-pg ol-pg-step"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      {pageNumbers(page, pages).map((n, i) =>
        n === null ? (
          <span key={`gap-${i}`} className="ol-pg-gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            className={cx('ol-pg', n === page && 'is-on')}
            aria-current={n === page ? 'page' : undefined}
            aria-label={`Page ${n}`}
            onClick={() => onPage(n)}
          >
            {n}
          </button>
        ),
      )}
      <button
        type="button"
        className="ol-pg ol-pg-step"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </nav>
  );
}

/**
 * The carousels under the list (owner 27-11: "no empty grey screen"): Buy it again (the firm's
 * past purchases), Related to items you viewed (the catalogue's similar products to what this
 * person viewed or the firm ordered), Recommended for you (the same item groups and brands) and
 * New launches. Every card is a catalogue card: final price incl. GST for price roles, nothing
 * else. Each renders nothing when empty.
 */
function OrderCarousels({ orders }: { orders: readonly OrderSummary[] }) {
  const home = useCatalogueHome();
  const h = home.state === 'ok' ? home.data : undefined;
  const recent = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const r = recent.state === 'ok' ? recent.data : undefined;
  const viewed = r?.recentlyViewed ?? [];
  // seeds: the products just viewed, then those the firm ordered
  const seeds = [...viewed.map((p) => p.id), ...orderedProductIds(orders)];
  const uniq = [...new Set(seeds)].slice(0, 3);
  const sim = (id: string | undefined) => (id ? `/catalogue/products/${id}/similar` : null);
  const s1 = useCatalogueQuery(sim(uniq[0]), SimilarResponse);
  const s2 = useCatalogueQuery(sim(uniq[1]), SimilarResponse);
  const s3 = useCatalogueQuery(sim(uniq[2]), SimilarResponse);
  const sims = [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : []));

  // Recommended: the item groups this person keeps shopping for and the brands the firm orders
  const groups = (r?.keepShopping ?? []).map((g) => g.group.slug).slice(0, 4);
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const facet = all.state === 'ok' ? (all.data?.facets.brands ?? []) : [];
  const brands = orderedBrands(orders)
    .map((b) => brandSlugOf(facet, b))
    .filter((x): x is string => x !== null);
  const g = useCatalogueQuery(
    groups.length ? productsPath({ group: groups.join(','), sort: 'bestseller' }) : null,
    ProductsResponse,
  );
  const b = useCatalogueQuery(
    brands.length ? productsPath({ brand: brands.join(','), sort: 'bestseller' }) : null,
    ProductsResponse,
  );

  const again = h?.boughtBefore ?? [];
  const related = mergePicks(sims, [...viewed.map((p) => p.id), ...again.map((p) => p.id)]);
  const recommended = mergePicks(
    [g.state === 'ok' ? (g.data?.items ?? []) : [], b.state === 'ok' ? (b.data?.items ?? []) : []],
    [...related.map((p) => p.id), ...again.map((p) => p.id)],
  );
  const fresh: Card[] = h?.newLaunches ?? [];
  return (
    <div className="ol-rails">
      <ProductCarousel
        id="ol-again"
        title="Buy it again"
        items={again}
        href="#bought"
        linkLabel="View all and manage"
        showLastBought
      />
      <ProductCarousel id="ol-related" title="Related to items you viewed" items={related} />
      <ProductCarousel id="ol-rec" title="Recommended for you" items={recommended} />
      <ProductCarousel
        id="ol-new"
        title="New launches"
        items={fresh}
        href={listHash({ sort: 'newest' })}
      />
      {viewed.length > 0 && (
        <ProductCarousel id="ol-viewed" title="Your recently viewed items" items={viewed} />
      )}
    </div>
  );
}

/**
 * `#orders` (Ruling 255; owner 27-11 "ours looks empty and amazon look nice"): Amazon's "Your
 * Orders". Tabs (Orders / Buy again / Not yet confirmed / Cancelled orders), a search box and the
 * period, ten orders a page with Previous 1 2 Next, then full-width carousels so the page never
 * ends in a grey field. The list holds the firm's order requests of the last 180 days.
 */
export function OrdersPage({ onFindDocument }: { onFindDocument: (n: string) => void }) {
  const q = useAccountQuery('/orders', OrdersResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  const home = useCatalogueHome();
  const again = home.state === 'ok' ? (home.data?.boughtBefore ?? []) : [];
  const ids = useId();
  const [tab, setTab] = useState<OrderTab>('orders');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<OrderPeriod>(DEFAULT_ORDER_PERIOD);
  const [page, setPage] = useState(1);
  const top = useRef<HTMLDivElement>(null);

  const shown = filterOrders(items, { tab, q: search, period });
  const counts = orderTabCounts(items, { q: search, period });
  const paged = pageOf(shown, page);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSearch(text);
    setPage(1);
    if (tab === 'buy_again') setTab('orders');
  };
  const toPage = (n: number) => {
    setPage(n);
    top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const countWord =
    tab === 'not_confirmed' ? 'not yet confirmed' : tab === 'cancelled' ? 'cancelled' : 'placed';

  return (
    <section className="page orders ol" aria-labelledby="t-orders">
      <div className="ol-wrap" ref={top}>
        <div className="ol-head">
          <h1 id="t-orders" className="ol-title" tabIndex={-1}>
            Your orders
          </h1>
          <form className="ol-search" role="search" onSubmit={submit}>
            <label className="sr-only" htmlFor={`${ids}-q`}>
              Search all orders
            </label>
            <span className="ol-search-box">
              <Icon name="search" size={18} />
              <input
                id={`${ids}-q`}
                type="search"
                value={text}
                maxLength={80}
                placeholder="Search all orders"
                onChange={(e) => {
                  setText(e.target.value);
                  if (e.target.value === '' && search !== '') {
                    setSearch('');
                    setPage(1);
                  }
                }}
              />
            </span>
            <button type="submit" className="ol-search-go">
              Search orders
            </button>
          </form>
        </div>

        <div className="ol-tabs" role="tablist" aria-label="Your orders">
          {ORDER_TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${ids}-tab-${t}`}
              aria-selected={tab === t}
              className={cx('ol-tab', tab === t && 'is-on')}
              onClick={() => {
                setTab(t);
                setPage(1);
              }}
            >
              {ORDER_TAB_LABELS[t]}
            </button>
          ))}
        </div>

        <div role="tabpanel" aria-labelledby={`${ids}-tab-${tab}`} className="ol-panel">
          {tab === 'buy_again' ? (
            again.length === 0 ? (
              <div className="mod ol-empty">
                <p className="empty">Products your store bought before show here.</p>
                <a className="btn primary" href="#shop">
                  <span className="btn-label">Go to Shop</span>
                </a>
              </div>
            ) : (
              <ul className="pgrid ol-again-grid" aria-label="Buy again">
                {again.map((p) => (
                  <ProductCard key={p.id} p={p} showLastBought />
                ))}
              </ul>
            )
          ) : (
            <>
              <div className="ol-count">
                <b>
                  {q.state === 'ok' ? shown.length : '…'} {shown.length === 1 ? 'order' : 'orders'}
                </b>{' '}
                {countWord} in{' '}
                <label className="sr-only" htmlFor={`${ids}-p`}>
                  Period
                </label>
                <select
                  id={`${ids}-p`}
                  className="ol-period"
                  value={period}
                  onChange={(e) => {
                    setPeriod(e.target.value as OrderPeriod);
                    setPage(1);
                  }}
                >
                  {ORDER_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {ORDER_PERIOD_LABELS[p]}
                    </option>
                  ))}
                </select>
                {search && (
                  <span className="ol-for">
                    for “{search}”{' '}
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        setText('');
                        setSearch('');
                        setPage(1);
                      }}
                    >
                      Clear
                    </button>
                  </span>
                )}
                {tab === 'orders' && counts.not_confirmed > 0 && (
                  <span className="ol-hint">{counts.not_confirmed} not yet confirmed</span>
                )}
              </div>
              {q.state === 'loading' && <Skeleton shape="orders" rows={3} />}
              {q.state === 'error' && (
                <ErrorState what="Your orders" code={q.code} onRetry={q.retry} />
              )}
              {q.state === 'ok' &&
                (paged.items.length === 0 ? (
                  <div className="mod ol-empty">
                    <p className="empty">
                      {items.length === 0
                        ? 'Your store has not sent an order request in the last 6 months.'
                        : search
                          ? 'No orders match your search in this period.'
                          : tab === 'not_confirmed'
                            ? 'Every order in this period is confirmed.'
                            : tab === 'cancelled'
                              ? 'No cancelled orders in this period.'
                              : 'No orders in this period.'}
                    </p>
                    {items.length === 0 && (
                      <a className="btn primary" href="#shop">
                        <span className="btn-label">Go to Shop</span>
                      </a>
                    )}
                  </div>
                ) : (
                  <ul className="mod or-list" aria-label="Your order requests">
                    {paged.items.map((o) => (
                      <OrderRow key={o.id} o={o} onFindDocument={onFindDocument} />
                    ))}
                  </ul>
                ))}
              <Pager page={paged.page} pages={paged.pages} onPage={toPage} />
            </>
          )}
        </div>
      </div>
      <OrderCarousels orders={items} />
    </section>
  );
}
