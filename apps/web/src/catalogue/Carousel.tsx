import { useCallback, useEffect, useRef, useState } from 'react';
import { PREFETCH_MAX, type ProductCard as Card } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { ProductCard } from './ProductCard';
import './catalogue.css';
import './carousel.css';

/**
 * A full-width product carousel, Amazon's "Buy it again" / "Related to items you viewed" (owner
 * 27-11-2026, Your orders): a white band across the page, the title with its link, "Page 1 of 6"
 * and ‹ › on the right, then one row of product cards that pages by the band's width. On a phone
 * it is a swipe row (no arrows, no page count). Renders nothing for an empty list.
 */
export function ProductCarousel({
  id,
  title,
  items,
  href,
  linkLabel = 'See all',
  showLastBought,
  note,
}: {
  id: string;
  title: string;
  /** A related card may carry its own "why related" spec line (Ruling 415). */
  items: readonly (Card & { why?: string | null })[];
  href?: string;
  linkLabel?: string;
  showLastBought?: boolean;
  /** A quiet line beside the title (a lower-confidence related row says how it was matched). */
  note?: string;
}) {
  const track = useRef<HTMLUListElement>(null);
  const [page, setPage] = useState({ at: 1, of: 1 });

  const measure = useCallback(() => {
    const el = track.current;
    if (!el || el.clientWidth === 0) return;
    const of = Math.max(1, Math.ceil((el.scrollWidth - 2) / el.clientWidth));
    const at = Math.min(of, Math.round(el.scrollLeft / el.clientWidth) + 1);
    setPage((p) => (p.at === at && p.of === of ? p : { at, of }));
  }, []);

  useEffect(() => {
    measure();
    const el = track.current;
    if (!el) return;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro?.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [measure, items.length]);

  if (items.length === 0) return null;
  const go = (dir: -1 | 1) => {
    const el = track.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth, behavior: 'smooth' });
  };
  return (
    <section className="crs" aria-labelledby={`h-${id}`}>
      <div className="crs-head">
        <h2 id={`h-${id}`} className="crs-title">
          {title}
        </h2>
        {note && <span className="crs-note">{note}</span>}
        {href && (
          <a className="crs-link" href={href}>
            {linkLabel}
          </a>
        )}
        {page.of > 1 && (
          <span className="crs-page" aria-live="polite">
            Page {page.at} of {page.of}
          </span>
        )}
      </div>
      <div className="crs-body">
        {page.of > 1 && (
          <button
            type="button"
            className="crs-arrow crs-prev"
            aria-label={`${title}: previous page`}
            disabled={page.at <= 1}
            onClick={() => go(-1)}
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
        <ul ref={track} className="crs-track" aria-label={title}>
          {items.map((p, i) => (
            <ProductCard
              key={p.id}
              p={p}
              why={p.why}
              prefetch={i < PREFETCH_MAX}
              showLastBought={showLastBought}
            />
          ))}
        </ul>
        {page.of > 1 && (
          <button
            type="button"
            className="crs-arrow crs-next"
            aria-label={`${title}: next page`}
            disabled={page.at >= page.of}
            onClick={() => go(1)}
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
      </div>
    </section>
  );
}
