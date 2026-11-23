import type { CategoryCode, CategoryTile } from '@mygronext/shared';
import type { IconName } from '../account/icons';
import { cx } from '../account/ui';
import { Photo } from './ProductCard';
import { listHash } from './useCatalogue';

/** A neutral glyph per category, for groups that have no photo yet. */
export const CATEGORY_GLYPH: Readonly<Record<CategoryCode, IconName>> = {
  IT: 'laptop',
  CE: 'tv',
  SDA: 'appliance',
  OTHER: 'box',
};

export type Group = CategoryTile['groups'][number] & { category: CategoryCode };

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
            <Photo id={g.photo?.id} alt="" glyph={CATEGORY_GLYPH[g.category]} />
            <span className="cg-name">{g.name}</span>
            <span className="cg-count">{countText(g.count)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Every group of every category, each knowing its category. */
export const allGroups = (cats: readonly CategoryTile[]): Group[] =>
  cats.flatMap((c) => c.groups.map((g) => ({ ...g, category: c.code })));
