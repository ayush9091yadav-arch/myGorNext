import type { CategoryCode, CategoryTile, MenuTile } from '@mygronext/shared';
import { cx } from '../account/ui';
import { BrandLogo } from './BrandLogo';
import { CATEGORY_GLYPH, Photo, productGlyph } from './ProductCard';
import { brandHash, listHash, productHash } from './useCatalogue';

export { CATEGORY_GLYPH };

export type Group = CategoryTile['groups'][number] & {
  category: CategoryCode;
  /** Owner 27-11: a demo picture of the type when no product of it has a photo. */
  art?: string;
  /** The picture is a product cut-out (shown whole), not a lifestyle photo (fills the square). */
  artCutout?: boolean;
};

const countText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/**
 * The label names the tile, so its photo is decorative (alt "").
 * Item groups as photo tiles with a 2-line label and a count (study 1.6 on Home, 1.18 in Shop).
 * `variant="tile"`: the filled 3×3 tiles on Home; `"icon"`: a round icon grid; `"shop"`: the
 * Shop category page's "Shop by type" tiles, each a real product photo of the group (Ruling 373).
 */
export function CategoryGrid({
  groups,
  variant,
  label,
}: {
  groups: readonly Group[];
  variant: 'tile' | 'icon' | 'shop';
  label?: string;
}) {
  return (
    <ul className={cx('cg', `cg-${variant}`)} aria-label={label}>
      {groups.map((g) => (
        <li key={`${g.category}-${g.slug}`}>
          <a href={listHash({ category: g.category, group: g.slug })}>
            {!g.photo && g.art ? (
              <span className={cx('ph-box', g.artCutout ? 'cg-cutout' : 'cg-art')}>
                <img src={g.art} alt="" loading="lazy" decoding="async" />
              </span>
            ) : (
              <Photo id={g.photo?.id} alt="" glyph={productGlyph(g.name)} />
            )}
            <span className="cg-name">{g.name}</span>
            {/* Ruling 394: a lighter tile, the count is read out, not shown */}
            <span className="cg-count sr-only">{countText(g.count)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ruling 394: ready-made lists as photo tiles (brands, popular types), the same look as "Shop
 * by type": a real product photo (a brand's name in the square when none; never a logo) and a
 * 2-line label; the count is read out.
 */
export function TileList({
  tiles,
  label,
  wordmarks,
  className,
}: {
  tiles: readonly MenuTile[];
  label?: string;
  /** Owner 27-11: a brand without a logo file shows its name as a clean wordmark, not a photo. */
  wordmarks?: boolean;
  className?: string;
}) {
  return (
    <ul className={cx('cg cg-shop', className)} aria-label={label}>
      {tiles.map((x) => (
        <li key={x.key}>
          <a
            href={
              'list' in x.open
                ? listHash(x.open.list)
                : 'product' in x.open
                  ? productHash(x.open.product)
                  : 'brand' in x.open
                    ? brandHash(x.open.brand)
                    : '#bought'
            }
          >
            {x.logo && 'brand' in x.open ? (
              // Ruling 423: a brand tile shows the brand's official logo
              <span className="ph-box cg-logo">
                <BrandLogo slug={x.open.brand} box={{ w: 64, h: 44 }} fill={0.6} decorative />
              </span>
            ) : x.logo && 'list' in x.open && x.open.list.brand ? (
              <span className="ph-box cg-logo">
                <BrandLogo slug={x.open.list.brand} box={{ w: 64, h: 44 }} fill={0.6} decorative />
              </span>
            ) : wordmarks && x.key.startsWith('b-') ? (
              <span className="ph-box cg-logo cg-wordmark" aria-hidden="true">
                <span>{x.label}</span>
              </span>
            ) : (
              <Photo id={x.photo} alt="" name={x.key.startsWith('b-') ? x.label : undefined} />
            )}
            <span className="cg-name">{x.label}</span>
            {x.a11y && <span className="cg-count sr-only"> {x.a11y}</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Every group of every category, each knowing its category. */
export const allGroups = (cats: readonly CategoryTile[]): Group[] =>
  cats.flatMap((c) => c.groups.map((g) => ({ ...g, category: c.code })));
