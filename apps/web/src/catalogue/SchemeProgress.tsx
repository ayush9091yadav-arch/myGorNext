import { schemeProgressOf, type SchemeProgress as Progress } from '@mygronext/shared';
import { Icon } from '../account/icons';
import './scheme-progress.css';

/**
 * The scheme slot on the product page (owner 27-11-2026, Amazon's "Shop for ₹2,275 more, get
 * ₹300 off" bar): the title, a green bar, a sub-line and a ›. Scheme data is not in myGroNext
 * yet, so no page passes one today; with no real progress it renders nothing.
 */
export function SchemeProgress({ scheme }: { scheme: Progress | null | undefined }) {
  const s = schemeProgressOf(scheme);
  if (!s) return null;
  const pct = s.progress === null ? null : Math.round(s.progress * 100);
  const body = (
    <>
      <span className="sp-text">
        <span className="sp-title">{s.title}</span>
        {pct !== null && (
          <span
            className="sp-bar"
            role="progressbar"
            aria-label={s.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span className="sp-fill" style={{ width: `${pct}%` }} />
          </span>
        )}
        {s.sub && <span className="sp-sub">{s.sub}</span>}
      </span>
      {s.href && <Icon name="chevron" size={20} />}
    </>
  );
  return s.href ? (
    <a className="sp" href={s.href}>
      {body}
    </a>
  ) : (
    <div className="sp">{body}</div>
  );
}
