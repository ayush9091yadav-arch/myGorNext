import { EMPTY_STATE } from '@mygronext/shared';
import { Icon } from './icons';

/**
 * Ruling 429 (Showroom Phase 3): an empty state: one 40 px line icon in a 96 px tinted circle, an
 * 18/700 headline, one 14 px line and one yellow button.
 */
export function EmptyState({
  kind,
  title,
  href = '#shop',
}: {
  kind: keyof typeof EMPTY_STATE;
  /** The headline when it is not the kind's own (no results: the words searched). */
  title?: string;
  href?: string;
}) {
  const e = EMPTY_STATE[kind];
  const head = title ?? ('title' in e ? e.title : '');
  return (
    <div className="es">
      <span className="es-ic" aria-hidden="true">
        <Icon name={e.icon} size={40} />
      </span>
      <h2 className="es-title">{head}</h2>
      <p className="es-line">{e.line}</p>
      <a className="btn primary es-go" href={href}>
        <span className="btn-label">{e.action}</span>
      </a>
    </div>
  );
}
