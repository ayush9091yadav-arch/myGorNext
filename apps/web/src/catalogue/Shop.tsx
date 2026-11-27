import type { CategoryCode } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { HelpCard } from '../account/ui';
import { CATEGORY_GLYPH } from './CategoryGrid';
import { CategoryFilters, CategoryLanding } from './CategoryLanding';
import { CatalogueAsOf, CatalogueNotice } from './ProductCard';
import { listHash, offersHash, useCatalogueHome } from './useCatalogue';
import './catalogue.css';

/**
 * Shop (decision 106, study 1.18): the menu pattern. A left rail of categories (IT, Consumer
 * electronics, Small domestic appliances, Other; the selected one white with an amber bar) and, beside it,
 * the open category's item groups as an icon grid with counts. `#shop/<CODE>` opens a category.
 * Ruling 373 (amends 300): the panel is the category's landing page (`CategoryLanding`): a
 * band with its counts, item groups as photo tiles, brands, price ranges for price roles, and
 * product rails, all from the catalogue's own reads.
 */
export function Shop({ code }: { code?: string }) {
  const q = useCatalogueHome();
  const cats = q.state === 'ok' && q.data ? q.data.categories : [];
  const open = cats.find((c) => c.code === code) ?? cats[0];
  const offers = q.state === 'ok' && q.data ? q.data.offers.length : 0;
  const bundles = q.state === 'ok' && q.data ? (q.data.bundles?.length ?? 0) : 0;

  return (
    <section className="page shop" aria-labelledby="t-shop">
      <div className="page-head">
        <h1 id="t-shop" className="page-title" tabIndex={-1}>
          Shop
        </h1>
      </div>
      <CatalogueNotice q={q} />
      {q.state === 'ok' && cats.length === 0 && (
        <p className="acct-notice" role="status">
          The catalogue is being set up.
        </p>
      )}
      {open && (
        <div className="shop-menu">
          <div className="shop-side">
            <nav className="shop-rail" aria-label="Categories">
              <ul>
                {cats.map((c) => (
                  <li key={c.code}>
                    <a
                      href={`#shop/${c.code}`}
                      aria-current={c.code === open.code ? 'true' : undefined}
                    >
                      <span className="shop-rail-ic" aria-hidden="true">
                        <Icon name={CATEGORY_GLYPH[c.code as CategoryCode]} size={26} />
                      </span>
                      <span className="shop-rail-label">{c.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <CategoryFilters key={open.code} cat={open} />
          </div>
          <div className="shop-panel">
            <CategoryLanding key={open.code} cat={open} bundles={bundles > 0} />
          </div>
        </div>
      )}
      {/* review P0 point 24: under the category content, Bundles first; a brand's offer is the
          end customer's, never the top of Shop */}
      {(offers > 0 || bundles > 0) && (
        <ul className="shop-links" aria-label="Bundles and customer offers">
          {bundles > 0 && (
            <li>
              <a href={listHash({ has: 'bundle' })}>
                <span className="shop-link-title">Bundles</span>
                <span className="shop-link-sub">Products sold together with add-ons</span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          )}
          {offers > 0 && (
            <li>
              <a href={offersHash()}>
                <span className="shop-link-title">Customer offers</span>
                <span className="shop-link-sub">What the brands give your customers</span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          )}
        </ul>
      )}
      {open && <HelpCard lead="Need details?" text="Call your GroNext team" />}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}
