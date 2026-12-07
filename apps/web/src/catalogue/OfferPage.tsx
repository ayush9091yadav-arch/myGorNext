import { useMemo } from 'react';
import {
  ProductsResponse,
  brandHash,
  brandKit,
  customerOffers,
  DEALER_WORDS,
  explainOffers,
  endsSoonText,
  offerTitleShown,
  brandTerms,
  can,
  offerGives,
  OFFER_LINE_TITLE,
  offerLineKind,
  type SlabTable,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { BrandLogo } from './BrandLogo';
import { CategoryTeamCard } from '../account/Team';
import { useMe } from '../session';
import { OfferChips, benefitRows, validText } from './OfferCard';
import { BenefitRow, ExplainButton } from './OfferExplainer';
import { OffersAsOf } from './Offers';
import { CatalogueNotice, NO_PRICE_ROLE } from './ProductCard';
import { ProductGrid } from './ProductList';
import { ShareButton } from './ShareButton';
import { listHash, offersHash, productsPath, useCatalogueQuery, useOffer } from './useCatalogue';
import './offers.css';
import { useUsageView } from '../usage';
import { formatDmy } from '../account/format';

/**
 * Owner 28-11 ("this page is not that great looking"): each benefit is a card with what it is
 * about (from the line's own fields or words), an icon in a tinted circle, then the line.
 */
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
  const view = useMemo(
    () =>
      o ? explainOffers({ offers: customerOffers([o]), product: null, showFirm: false }) : null,
    [o],
  );
  if (!o || !gives || !view)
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

  // with customer benefits shown above, only the lines the explainer leaves out (the partner's
  // finance terms); for a partner-only offer, every line
  // slabs that differ by product set (laptops vs AIO at the same bill) need the column table:
  // the explainer's card keeps only the highest, so the page keeps the exact table instead
  const exact = gives.tables.some((t) => t.columns.length > 1);
  const rich = view.benefits.length > 0 && !exact;
  const partnerLines = !rich
    ? gives.lines
    : gives.lines.filter((l) => DEALER_WORDS.test(benefitRows(l, o.brand.name).join(' ')));
  return (
    <article className="page op" aria-labelledby="t-offer">
      <a className="crumb" href={offersHash()}>
        <Icon name="chevron" size={16} className="crumb-ic" />
        Customer offers
      </a>
      {/* owner 28-11 ("looks like AI slop"): amazon.in's product top, not a banner. The brand's
          logo and "Visit the store" link, the title and the brand's headline on the left; the
          dates and the one action in a box on the right, as the buy box. */}
      <div className="op-top">
        <header className="mod op-head">
          <div className="op-title-row">
            <h1 id="t-offer" className="op-title" tabIndex={-1}>
              {offerTitleShown(o.title, o.brand.name)}
            </h1>
            {/* review P1 point 42: share the offer (the offer's words, dates and link) */}
            <ShareButton offer={o} />
          </div>
          {/* Ruling 418: the offer's brand opens its store. */}
          <a className="op-store" href={brandHash(o.brand.slug)}>
            {brandKit(o.brand.slug) && (
              <BrandLogo slug={o.brand.slug} box={{ w: 64, h: 22 }} decorative />
            )}
            Visit the {o.brand.name} Store
          </a>
          <p className="op-headline">{o.headline}</p>
          <OfferChips o={o} />
        </header>
        <aside className="mod op-box" aria-label="Offer dates">
          {endsSoonText(o.validTo) && <p className="op-ends">{endsSoonText(o.validTo)}</p>}
          <dl className="op-when">
            <div>
              <dt>Starts</dt>
              <dd>{formatDmy(o.validFrom)}</dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>{formatDmy(o.validTo)}</dd>
            </div>
          </dl>
          <p className="op-dates">{validText(o.validFrom, o.validTo)}</p>
          {/* Ruling 416: none for a partner-only offer (customerOffers). */}
          <ExplainButton offers={[o]} product={null} />
        </aside>
      </div>
      <section className="mod op-gives" aria-labelledby="h-op-gives">
        <h2 id="h-op-gives" className="sec-title">
          What the offer gives
        </h2>
        {/* review P1 point 42: the bill slabs as one table per bank group */}
        {!rich && gives.tables.map((t, i) => <SlabTableView key={i} t={t} />)}
        {/* owner 28-11 ("even for laptop it should look like this"): the customer's offers as the
            explainer shows them (bank logos, the cashback large, the slabs); the finance terms
            meant for the partner (processing fee, DBD…) in a plain table under them */}
        {rich ? (
          <ul className="xp-list op-xp">
            {view.benefits.map((b) => (
              <BenefitRow key={b.key} b={b} />
            ))}
          </ul>
        ) : null}
        {partnerLines.length > 0 && (
          <>
            {rich && <h3 className="op-partner">For you (partner terms)</h3>}
            <table className="op-table">
              <tbody>
                {partnerLines.map((l, i) => {
                  const [lead, ...rest] = benefitRows(l, o.brand.name);
                  return (
                    <tr key={i}>
                      <th scope="row">
                        {OFFER_LINE_TITLE[offerLineKind(l, [lead, ...rest].join(' '))]}
                      </th>
                      <td>
                        <p className="op-lead">{lead}</p>
                        {rest.map((x, j) => (
                          <p key={j} className="op-sub">
                            {x}
                          </p>
                        ))}
                        {l.selectedOnly === true && <p className="op-sub">For selected stores</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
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
