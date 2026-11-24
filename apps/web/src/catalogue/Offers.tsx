import { useMemo } from 'react';
import { CATEGORY_NAMES, type OfferCard as Card } from '@mygronext/shared';
import { istParts } from '../account/format';
import { HelpCard } from '../account/ui';
import { OfferCard } from './OfferCard';
import { CatalogueNotice } from './ProductCard';
import { offersHash, parseOffersQuery, useOffers } from './useCatalogue';
import './offers.css';
import { useUsageView } from '../usage';

const HOUR_MS = 60 * 60_000;

/** Decision 123: only when the offers are over an hour old, one quiet "updated" line. */
export function OffersAsOf({ asOf }: { asOf?: string }) {
  if (!asOf || Date.now() - new Date(asOf).getTime() <= HOUR_MS) return null;
  const { date, time } = istParts(asOf);
  return (
    <p className="cat-asof">
      Offers updated {date}, {time}
    </p>
  );
}

/** Offers grouped by brand, keeping the list order (ending soonest first) inside each. */
function byBrand(offers: readonly Card[]): { slug: string; name: string; offers: Card[] }[] {
  const out: { slug: string; name: string; offers: Card[] }[] = [];
  for (const o of offers) {
    const g = out.find((x) => x.slug === o.brand.slug);
    if (g) g.offers.push(o);
    else out.push({ slug: o.brand.slug, name: o.brand.name, offers: [o] });
  }
  return out;
}

/**
 * `#offers` (decision 124): the live brand offers, category chips (only categories that have
 * offers) and brand chips with counts, then the offers grouped by brand. Brand material is shown
 * as data: GroNext's own words are only the labels.
 */
export function Offers({ qs }: { qs: string }) {
  const f = useMemo(() => parseOffersQuery(qs), [qs]);
  const q = useOffers(f);
  useUsageView('offer_list_view');
  const d = q.state === 'ok' ? q.data : undefined;
  const groups = d ? byBrand(d.offers) : [];
  const go = (next: typeof f) => {
    window.location.hash = offersHash(next);
  };

  return (
    <section className="page offers" aria-labelledby="t-offers">
      <div className="page-head">
        <h1 id="t-offers" className="page-title" tabIndex={-1}>
          Customer offers
        </h1>
        {d && d.offers.length > 0 && (
          <p className="sec-count">
            {d.offers.length} {d.offers.length === 1 ? 'offer' : 'offers'}
          </p>
        )}
      </div>
      <CatalogueNotice q={q} />
      {d && d.categories.length > 1 && (
        <div className="chips" role="group" aria-label="Categories">
          <button
            type="button"
            className="chip"
            aria-pressed={!f.category}
            onClick={() => go({ brand: f.brand })}
          >
            All
          </button>
          {d.categories.map((c) => (
            <button
              key={c.code}
              type="button"
              className="chip"
              aria-pressed={f.category === c.code}
              onClick={() => go({ category: c.code })}
            >
              {CATEGORY_NAMES[c.code]} <span className="chip-n">{c.count}</span>
            </button>
          ))}
        </div>
      )}
      {d && d.brands.length > 1 && (
        <div className="chips" role="group" aria-label="Brands">
          <button
            type="button"
            className="chip"
            aria-pressed={!f.brand}
            onClick={() => go({ category: f.category })}
          >
            All brands
          </button>
          {d.brands.map((b) => (
            <button
              key={b.slug}
              type="button"
              className="chip"
              aria-pressed={f.brand === b.slug}
              onClick={() => go({ ...f, brand: b.slug })}
            >
              {b.name} <span className="chip-n">{b.count}</span>
            </button>
          ))}
        </div>
      )}
      {d && groups.length === 0 && !f.brand && (
        <p className="acct-notice">
          No customer offers right now. <a href="#shop">Browse Shop</a>
        </p>
      )}
      {d && groups.length === 0 && f.brand && (
        <p className="acct-notice">
          No offers for this brand now.{' '}
          <a href={offersHash({ category: f.category })}>See all customer offers</a>
        </p>
      )}
      {groups.map((g) => (
        <section key={g.slug} className="mod offers-brand" aria-labelledby={`h-ob-${g.slug}`}>
          <h2 id={`h-ob-${g.slug}`} className="sec-title">
            {g.name}
          </h2>
          <ul className="ogrid" aria-label={`${g.name} offers`}>
            {g.offers.map((o) => (
              <OfferCard key={o.id} o={o} />
            ))}
          </ul>
        </section>
      ))}
      {d && d.offers.length > 0 && (
        <HelpCard lead="Questions on an offer?" text="Call your GroNext team" />
      )}
      <OffersAsOf asOf={q.asOf} />
    </section>
  );
}
