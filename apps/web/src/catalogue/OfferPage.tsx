import { useMemo } from 'react';
import {
  ProductsResponse,
  brandHash,
  brandTerms,
  can,
  offerGives,
  type SlabTable,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { CategoryTeamCard } from '../account/Team';
import { useMe } from '../session';
import { OfferChips, benefitRows, validText } from './OfferCard';
import { ExplainButton } from './OfferExplainer';
import { OffersAsOf } from './Offers';
import { CatalogueNotice, NO_PRICE_ROLE } from './ProductCard';
import { ProductGrid } from './ProductList';
import { ShareButton } from './ShareButton';
import { listHash, offersHash, productsPath, useCatalogueQuery, useOffer } from './useCatalogue';
import './offers.css';
import { useUsageView } from '../usage';

/** The products an offer covers: its first page, and the whole list behind "See all". */
function OfferProducts({ id }: { id: string }) {
  const me = useMe();
  const q = useCatalogueQuery(productsPath({ offer: id }), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  if (!d || d.items.length === 0) return null;
  return (
    <section className="mod op-products" aria-labelledby="h-op-products">
      <div className="sec-head">
        <h2 id="h-op-products" className="sec-title">
          Products in this offer
        </h2>
        {d.total > d.items.length && (
          <a className="see-all" href={listHash({ offer: id })}>
            See all {d.total}
            <Icon name="chevron" size={16} />
          </a>
        )}
      </div>
      {!can(me.role, 'catalogue.price') && <p className="cat-note">{NO_PRICE_ROLE}</p>}
      <ProductGrid items={d.items} label="Products in this offer" />
    </section>
  );
}

/**
 * Review P1 point 42: one bank group's bill slabs: a row per slab, a column per product set, the
 * cashback in the cell (the offer's own figures; never a price after cashback).
 */
function SlabTableView({ t }: { t: SlabTable }) {
  return (
    <div className="op-slabs">
      <table>
        <caption>
          <span className="op-slabs-title">{t.title}</span>
          {t.banks && <span className="op-slabs-sub">{t.banks}</span>}
          {t.cap && <span className="op-slabs-sub">{t.cap}</span>}
          {t.till && <span className="op-slabs-sub">{t.till}</span>}
        </caption>
        <thead>
          <tr>
            <th scope="col">Bill of</th>
            {t.columns.map((c) => (
              <th key={c} scope="col">
                {t.columns.length === 1 ? `Cashback · ${c}` : c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r) => (
            <tr key={r.bill}>
              <th scope="row">{r.bill}</th>
              {r.cells.map((c, i) => (
                <td key={i}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * `#offer/<id>` (decisions 120, 124): the brand, the approved title, type and audience, the
 * dates, what each live line gives and to which products, the category head's note, the fixed
 * brand terms line, then the products it covers (prices per role). An ended or withdrawn offer
 * is "not found".
 */
export function OfferPage({ id }: { id: string }) {
  const q = useOffer(id);
  useUsageView('offer_view', id);
  const o = q.state === 'ok' ? q.data : undefined;
  const gives = useMemo(() => (o ? offerGives(o) : null), [o]);
  if (!o || !gives)
    return (
      <section className="page op" aria-label="Customer offer">
        <a className="crumb" href={offersHash()}>
          <Icon name="chevron" size={16} className="crumb-ic" />
          Customer offers
        </a>
        {q.state === 'not_found' ? (
          <p className="acct-notice" role="status">
            This offer is not running now.
          </p>
        ) : (
          <CatalogueNotice q={q} />
        )}
      </section>
    );

  return (
    <article className="page op" aria-labelledby="t-offer">
      <a className="crumb" href={offersHash()}>
        <Icon name="chevron" size={16} className="crumb-ic" />
        Customer offers
      </a>
      <header className="mod op-head">
        {/* Ruling 418: the offer's brand opens its store. */}
        <a className="oc-brand op-store" href={brandHash(o.brand.slug)}>
          {o.brand.name}
        </a>
        <div className="op-title-row">
          <h1 id="t-offer" className="op-title" tabIndex={-1}>
            {o.title}
          </h1>
          {/* review P1 point 42: share the offer (the offer's words, dates and link) */}
          <ShareButton offer={o} />
        </div>
        <p className="op-headline">{o.headline}</p>
        <OfferChips o={o} />
        <p className="op-dates">{validText(o.validFrom, o.validTo)}</p>
        {/* Ruling 416: none for a partner-only offer (customerOffers). */}
        <ExplainButton offers={[o]} product={null} />
      </header>
      <section className="mod op-gives" aria-labelledby="h-op-gives">
        <h2 id="h-op-gives" className="sec-title">
          What the offer gives
        </h2>
        {/* review P1 point 42: the bill slabs as one table per bank group */}
        {gives.tables.map((t, i) => (
          <SlabTableView key={i} t={t} />
        ))}
        <ol className="op-lines">
          {gives.lines.map((l, i) => (
            <li key={i} className="op-line">
              <ul>
                {benefitRows(l, o.brand.name).map((r, j) => (
                  <li key={j}>{r}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {o.note && (
          <div className="op-note">
            <p className="op-note-label">Note for partners</p>
            <p>{o.note}</p>
          </div>
        )}
        <p className="op-terms">{brandTerms(o.brand.name)}</p>
      </section>
      <OfferProducts id={o.id} />
      <CategoryTeamCard category={o.category} lead="Questions on this offer?" />
      <OffersAsOf asOf={q.asOf} />
    </article>
  );
}
