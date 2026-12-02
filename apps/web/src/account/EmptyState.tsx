import { EMPTY_STATE, ERROR_STATE, errorReason } from '@mygronext/shared';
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

/**
 * Review P1 point 64 (Ruling 432 Part C): a failed load, in the empty state's shape: the icon
 * circle, "We could not load this", one reason line (busy, offline, or what did not load) and
 * the yellow Try again. Inside a module (Home) the headline is an h3 under the module's own.
 */
export function ErrorState({
  what,
  code,
  onRetry,
  level = 2,
}: {
  /** What did not load, as the start of a sentence: "Your orders", "The catalogue". */
  what: string;
  /** The API's error code, when it sent one. */
  code?: string | undefined;
  onRetry: () => void;
  level?: 2 | 3;
}) {
  const Head = level === 3 ? 'h3' : 'h2';
  return (
    <div className="es es-err" role="status">
      <span className="es-ic" aria-hidden="true">
        <Icon name={ERROR_STATE.icon} size={40} />
      </span>
      <Head className="es-title">{ERROR_STATE.title}</Head>
      <p className="es-line">{errorReason(code, what)}</p>
      <button type="button" className="btn primary es-go" onClick={onRetry}>
        <span className="btn-label">{ERROR_STATE.action}</span>
      </button>
    </div>
  );
}
