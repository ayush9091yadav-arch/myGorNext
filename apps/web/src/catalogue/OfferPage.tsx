import { useMemo } from 'react';
import {
  ProductsResponse,
  brandHash,
  brandKit,
  brandTerms,
  can,
  offerGives,
  OFFER_LINE_TITLE,
  offerLineKind,
  storeLook,
  type OfferLineKind,
  type SlabTable,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import type { CSSProperties } from 'react';
import { BrandLogo } from './BrandLogo';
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

/**
 * Owner 28-11 ("this page is not that great looking"): each benefit is a card with what it is
 * about (from the line's own fields or words), an icon in a tinted circle, then the line.
 */
const KIND_ICON: Record<OfferLineKind, IconName> = {
  card: 'percent',
  upi: 'percent',
  emi: 'card',
  warranty: 'shield',
  finance: 'card',
  buyback: 'repeat',
  referral: 'users',
  software: 'gift',
  gift: 'gift',
  brand: 'sparkle',
};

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
  const look = storeLook(o ? brandKit(o.brand.slug) : null);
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
      <header
        className="mod op-head"
        style={
          {
            '--op-band': look.band,
            '--op-band-ink': look.bandInk,
            '--op-soft': look.soft,
          } as CSSProperties
        }
      >
        <div className="op-band">
          {/* Ruling 418: the offer's brand opens its store. */}
          <a
            className="op-store"
            href={brandHash(o.brand.slug)}
            aria-label={`${o.brand.name} store`}
          >
            <span className="op-logo">
              {brandKit(o.brand.slug) ? (
                <BrandLogo slug={o.brand.slug} box={{ w: 120, h: 40 }} decorative />
              ) : (
                <b>{o.brand.name}</b>
              )}
            </span>
            <span className="op-store-link">
              Visit the {o.brand.name} store <Icon name="chevron" size={14} />
            </span>
          </a>
        </div>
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
          {gives.lines.map((l, i) => {
            const rows = benefitRows(l, o.brand.name);
            const kind = offerLineKind(l, rows.join(' '));
            return (
              <li key={i} className={`op-line op-k-${kind}`}>
                <span className="op-line-ic" aria-hidden="true">
                  <Icon name={KIND_ICON[kind]} size={22} />
                </span>
                <div>
                  <p className="op-line-kind">{OFFER_LINE_TITLE[kind]}</p>
                  <ul>
                    {rows.map((r, j) => (
                      <li key={j}>{r}</li>
                    ))}
                  </ul>
                </div>
              </li>
            );
          })}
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
