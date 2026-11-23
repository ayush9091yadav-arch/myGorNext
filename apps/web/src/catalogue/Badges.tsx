import {
  BADGE_A11Y,
  BADGE_LABEL,
  cardBadges,
  productBadges,
  type BadgeFacts,
  type ProductBadge,
} from '@mygronext/shared';
import './badges.css';

/**
 * Product badges (Ruling 408), Amazon style: small rounded labels, one calm colour per kind
 * (tokens.css `--badge-*`). Each shows its short word and tells a screen reader the full one.
 * `card`: at most two, by priority, stacked at the top-left of the photo box. `page`: every one
 * that applies, in a row.
 */
export function BadgeList({
  list,
  variant,
}: {
  list: readonly ProductBadge[];
  variant: 'card' | 'page';
}) {
  if (list.length === 0) return null;
  return (
    // Spans: a card's badges sit inside its link (phrasing content), and add their words to
    // the link's name; the product page's are a named list.
    <span
      className={`bdg-list bdg-${variant}`}
      {...(variant === 'page' && { role: 'list', 'aria-label': 'Product badges' })}
    >
      {list.map((b) => (
        <span
          key={b}
          className={`bdg bdg-k-${b}`}
          {...(variant === 'page' && { role: 'listitem' })}
        >
          <span aria-hidden="true">{BADGE_LABEL[b]}</span>
          <span className="sr-only">{BADGE_A11Y[b]}</span>
        </span>
      ))}
    </span>
  );
}

/** The two badges of a product card, on its photo. */
export const CardBadges = ({ p }: { p: BadgeFacts }) => (
  <BadgeList list={cardBadges(p)} variant="card" />
);

/** Every badge of a product, for the product page. */
export const PageBadges = ({ p }: { p: BadgeFacts }) => (
  <BadgeList list={productBadges(p)} variant="page" />
);

/**
 * The badges as words only, next to a name whose photo is hidden from screen readers (a result
 * row, a Wish List line): "Bestseller in its category. New launch."
 */
export function BadgeWords({ list }: { list: readonly ProductBadge[] }) {
  if (list.length === 0) return null;
  return <p className="sr-only">{list.map((b) => `${BADGE_A11Y[b]}.`).join(' ')}</p>;
}
