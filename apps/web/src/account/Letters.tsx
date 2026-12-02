import { useEffect, useRef, useState } from 'react';
import {
  INVALIDATES,
  LETTER_KIND_LABEL,
  LetterResponse,
  LettersResponse,
  brandMark,
  letterLogoSlug,
  can,
  letterMeta,
  type LetterCard,
  type LetterKind,
} from '@mygronext/shared';
import { useMe } from '../session';
import { recordUsage } from '../usage';
import { AccountNotice, AsOf } from './AsOf';
import { FileViewer } from './FileViewer';
import { Icon } from './icons';
import { SectionHeader, Skeleton, cx } from './ui';
import { queryCache, useAccountQuery } from './useAccountQuery';
import { BrandLogo } from '../catalogue/BrandLogo';

/**
 * The tile at the start of a letter row: the brand's logo when it has one (Ruling 430), else its
 * initials, or the GroNext mark.
 */
function Mark({ brand }: { brand: string | null }) {
  const slug = letterLogoSlug(brand);
  if (slug !== null)
    return (
      <span className="lt-mark is-logo" aria-hidden="true">
        <BrandLogo slug={slug} box={{ w: 36, h: 24 }} fill={0.7} decorative />
      </span>
    );
  return (
    <span className={cx('lt-mark', brand === null && 'is-gronext')} aria-hidden="true">
      {brandMark(brand)}
    </span>
  );
}

export function LetterRow({ l }: { l: LetterCard }) {
  const m = letterMeta(l);
  return (
    <li className={cx('lt-row', l.unread && !l.older && 'is-unread')}>
      <a href={`#letter/${l.id}`}>
        <Mark brand={l.brand} />
        <span className="lt-main">
          <span className="lt-title">
            {l.unread && !l.older && <span className="lt-dot" aria-label="New" role="img" />}
            {l.title}
          </span>
          <span className="lt-sub">
            <span className="lt-kind">{m.kind}</span>
            <span>{l.brand ?? 'GroNext'}</span>
            <span>{m.date}</span>
            {m.valid && <span className={cx('lt-valid', l.older && 'is-ended')}>{m.valid}</span>}
          </span>
        </span>
        <Icon name="chevron" size={16} className="l-chev" />
      </a>
    </li>
  );
}

type Filter = { kind?: LetterKind; brand?: string };

/**
 * Ruling 401: Letters, GroNext's scheme letters and the brands' letters for this firm. Chips by
 * kind and by brand; the current letters first, then Older (ended, kept 12 months). One read of
 * the whole list (kept offline on the phone), filtered here.
 */
export function LettersPage({ brand }: { brand?: string } = {}) {
  const q = useAccountQuery('/letters', LettersResponse);
  // Ruling 418: a brand store's "See all" opens the list on that brand (`#letters?brand=<code>`).
  const [f, setF] = useState<Filter>(brand === undefined ? {} : { brand });
  const d = q.state === 'ok' ? q.data : undefined;
  const shown = (d?.letters ?? []).filter(
    (l) =>
      (f.kind === undefined || l.kind === f.kind) &&
      (f.brand === undefined || l.brandCode === f.brand),
  );
  const current = shown.filter((l) => !l.older);
  const older = shown.filter((l) => l.older);
  const chip = (key: string, label: string, on: boolean, next: Filter) => (
    <button
      key={key}
      type="button"
      className="chip"
      aria-pressed={on}
      onClick={() => setF(on ? {} : next)}
    >
      {label}
    </button>
  );

  return (
    <section className="page letters" aria-labelledby="t-letters">
      <div className="page-head">
        <h1 id="t-letters" className="page-title" tabIndex={-1}>
          Letters
        </h1>
        <p className="lt-lede">
          Scheme letters, price changes and notices from GroNext and brands.
        </p>
      </div>
      <AccountNotice q={q} />
      {q.state === 'loading' && <Skeleton rows={5} />}
      {d && d.letters.length === 0 && <p className="empty">No letters yet</p>}
      {d && d.letters.length > 0 && (
        <>
          {(d.kinds.length > 1 || d.brands.length > 0) && (
            <div className="chips" role="group" aria-label="Show">
              {chip('all', 'All', f.kind === undefined && f.brand === undefined, {})}
              {d.kinds.map((k) => chip(`k-${k}`, LETTER_KIND_LABEL[k], f.kind === k, { kind: k }))}
              {d.brands.map((b) =>
                chip(`b-${b.code}`, b.name, f.brand === b.code, { brand: b.code }),
              )}
            </div>
          )}
          <section className="mod lt-mod" aria-labelledby="h-lt-now">
            <SectionHeader
              id="h-lt-now"
              title={
                <>
                  Current <span className="sec-count">{current.length}</span>
                </>
              }
            />
            {current.length === 0 ? (
              <p className="empty">No current letters</p>
            ) : (
              <ul className="lt-list">
                {current.map((l) => (
                  <LetterRow key={l.id} l={l} />
                ))}
              </ul>
            )}
          </section>
          {older.length > 0 && (
            <section className="mod lt-mod" aria-labelledby="h-lt-old">
              <SectionHeader
                id="h-lt-old"
                title={
                  <>
                    Older <span className="sec-count">{older.length}</span>
                  </>
                }
              />
              <p className="lt-note">Ended letters stay here for 12 months.</p>
              <ul className="lt-list">
                {older.map((l) => (
                  <LetterRow key={l.id} l={l} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}

/**
 * One letter: its note, and its files ON the page in the shared file viewer (Download, Share).
 * Opening it is a `letter_view` event; the server marks it read, so the list and the notices are
 * re-read.
 */
export function LetterPage({ id }: { id: string }) {
  const q = useAccountQuery(`/letters/${id}`, LetterResponse);
  const [pick, setPick] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const l = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!l || seen.current) return;
    seen.current = true;
    recordUsage('letter_view', l.id);
    queryCache.invalidate(...INVALIDATES.letterOpened);
    title.current?.focus();
  }, [l]);

  const file = l?.files[pick] ?? l?.files[0];
  const m = l ? letterMeta(l) : null;
  return (
    <section className="page letter" aria-labelledby="t-letter">
      <div className="page-head lt-page-head">
        <a className="dd-back" href="#letters">
          <Icon name="chevron" size={16} className="flip" />
          Letters
        </a>
        {l && m && (
          <div className="lt-head">
            <Mark brand={l.brand} />
            <div>
              <h1 id="t-letter" className="page-title" tabIndex={-1} ref={title}>
                {l.title}
              </h1>
              <p className="lt-sub">
                <span className="lt-kind">{m.kind}</span>
                <span>{l.brand ?? 'GroNext'}</span>
                <span>Dated {m.date}</span>
                {m.valid && (
                  <span className={cx('lt-valid', l.older && 'is-ended')}>{m.valid}</span>
                )}
              </p>
            </div>
          </div>
        )}
      </div>
      {q.state === 'not_found' ? (
        <p className="empty">This letter is no longer shown.</p>
      ) : (
        <AccountNotice q={q} />
      )}
      {q.state === 'loading' && <Skeleton rows={4} />}
      {l && (
        <>
          {l.note && (
            <section className="mod lt-note-mod" aria-label="Note">
              <p className="lt-text">{l.note}</p>
            </section>
          )}
          {l.files.length > 1 && (
            <div className="chips" role="group" aria-label="Files">
              {l.files.map((x, i) => (
                <button
                  key={x.id}
                  type="button"
                  className="chip"
                  aria-pressed={x.id === file?.id}
                  onClick={() => setPick(i)}
                >
                  {x.name}
                </button>
              ))}
            </div>
          )}
          {file && (
            <section className="mod lt-file" aria-label="Letter">
              <FileViewer
                key={file.id}
                title={l.title}
                type={file.type}
                viewPath={`/letters/${l.id}/files/${file.id}?as=view`}
                downloadPath={`/letters/${l.id}/files/${file.id}?as=download`}
                fileName={file.name}
              />
            </section>
          )}
        </>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}

/** Home: "New letters", the unread current letters (at most 3), for a role that may read them. */
export function LettersStrip() {
  const may = can(useMe().role, 'letters.view');
  const q = useAccountQuery(may ? '/letters' : null, LettersResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const fresh = (d?.letters ?? []).filter((l) => l.unread && !l.older);
  if (!may || fresh.length === 0) return null;
  return (
    <section className="mod lt-strip" aria-labelledby="h-lt-new">
      <SectionHeader
        id="h-lt-new"
        title={
          <>
            New letters <span className="sec-count">{d?.unread ?? fresh.length}</span>
          </>
        }
        href="#letters"
      />
      <ul className="lt-list">
        {fresh.slice(0, 3).map((l) => (
          <LetterRow key={l.id} l={l} />
        ))}
      </ul>
    </section>
  );
}
