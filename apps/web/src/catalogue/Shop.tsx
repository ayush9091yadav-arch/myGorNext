import type { CategoryCode } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { HelpCard } from '../account/ui';
import { CATEGORY_GLYPH, CategoryGrid } from './CategoryGrid';
import { CatalogueAsOf, CatalogueNotice } from './ProductCard';
import { listHash, useCatalogueHome } from './useCatalogue';
import './catalogue.css';

/**
 * Shop (decision 106, study 1.18): the menu pattern. A left rail of categories (IT, Consumer
 * electronics, Home appliances, Other; the selected one white with an amber bar) and, beside it,
 * the open category's item groups as an icon grid with counts. `#shop/<CODE>` opens a category.
 */
export function Shop({ code }: { code?: string }) {
  const q = useCatalogueHome();
  const cats = q.state === 'ok' && q.data ? q.data.categories : [];
  const open = cats.find((c) => c.code === code) ?? cats[0];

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
          <div className="shop-panel">
            <h2 className="shop-head" id="h-shop-cat">
              <span>{open.name}</span>
            </h2>
            <CategoryGrid
              variant="icon"
              label={open.name}
              groups={open.groups.map((g) => ({ ...g, category: open.code }))}
            />
            <a className="count-link shop-all" href={listHash({ category: open.code })}>
              See all in {open.name}
              <Icon name="chevron" size={16} />
            </a>
          </div>
        </div>
      )}
      {open && <HelpCard lead="Need details?" text="Call your GroNext team" />}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}
