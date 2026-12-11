import { useEffect, useRef, useState } from 'react';
import {
  SCHEME_USAGE_CODE,
  SCHEME_WORDS,
  SchemeCartHintResponse,
  SchemePopupsResponse,
  SchemeResponse,
  SchemesForItemResponse,
  SchemesResponse,
  cartHintFor,
  cartHintView,
  createPopupGate,
  daysLeftText,
  homeSchemes,
  maySeeSchemes,
  schemePhotosOf,
  popupSeenPath,
  productSchemeLines,
  schemeCardView,
  schemeCompactView,
  type SchemeCard,
  type SchemeCartHint,
  type SchemePopup,
} from '@mygronext/shared';
import { apiGet, apiPost } from '../api/client';
import { AccountNotice, AsOf } from '../account/AsOf';
import { Icon } from '../account/icons';
import { SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { SchemeProgress } from '../catalogue/SchemeProgress';
import { SchemeDetailView } from './SchemeDetail';
import { SchemeThumb } from './SchemePhotos';
import { useMe } from '../session';
import { recordUsage } from '../usage';
import { z } from 'zod';
import './schemes.css';

/** The progress bar of a scheme card (nothing when the scheme has no bar). */
function Bar({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const pct = Math.round(value * 100);
  return (
    <span
      className="sch-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <span className="sch-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

/** One scheme as a card: title, what it gives, the bar, the next step, earned, reward, days left. */
export function SchemeCardItem({
  card,
  photo = 'thumb',
}: {
  card: SchemeCard;
  /** `thumb`: a small picture on the left (the list); `top`: the first photo across the top (Home). */
  photo?: 'thumb' | 'top';
}) {
  const v = schemeCardView(card);
  const first = schemePhotosOf(card)[0];
  return (
    <li className="sch-card-li">
      <a
        className={cx(
          'sch-card',
          v.status !== 'active' && 'is-quiet',
          first && (photo === 'top' ? 'has-top' : 'has-thumb'),
        )}
        href={`#scheme/${v.code}`}
        aria-label={v.label}
      >
        <SchemeThumb
          photo={first}
          className={photo === 'top' ? 'sch-card-top' : 'sch-card-thumb'}
          size={photo === 'top' ? 'full' : 'thumb'}
          fit={photo === 'top'}
        />
        <span className="sch-top">
          <span className="sch-title">{v.title}</span>
          {v.pill && <span className="sch-pill">{v.pill}</span>}
        </span>
        <span className="sch-headline">{v.headline}</span>
        <Bar value={v.bar} label={v.title} />
        {v.gap && <span className="sch-gap">{v.gap}</span>}
        {v.earned && <span className="sch-earned">{v.earned}</span>}
        {v.reward && <span className="sch-reward">{v.reward}</span>}
        <span className="sch-foot">
          <span>{v.validity}</span>
          {v.daysLeft && (
            <span className={cx('sch-days', v.urgent && 'is-urgent')}>{v.daysLeft}</span>
          )}
        </span>
        <Icon name="chevron" size={16} className="sch-go" />
      </a>
    </li>
  );
}

/** Home: "Schemes for you", the three closest to their next reward. Nothing without schemes. */
/**
 * Home's compact scheme card (owner 11-12-2026, as the app): the name on one line, a slim bar
 * with "18 / 20", one next-step line and a small days-left tag (red only on the last day). The
 * whole card opens the scheme, where the target and the estimate (to be confirmed by GroNext
 * team) are.
 */
export function SchemeMiniItem({ card }: { card: SchemeCard }) {
  const v = schemeCompactView(card);
  return (
    <li className="sch-mini-li">
      <a className="sch-mini" href={`#scheme/${v.code}`} aria-label={v.label}>
        <span className="sch-mini-title">{v.title}</span>
        {v.bar !== null && (
          <span className="sch-mini-barrow">
            <span
              className="sch-mini-bar"
              role="progressbar"
              aria-label={v.title}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(v.bar * 100)}
            >
              <i style={{ width: `${Math.round(v.bar * 100)}%` }} />
            </span>
            {v.count && <span className="sch-mini-count">{v.count}</span>}
          </span>
        )}
        {v.next && <span className="sch-mini-next">{v.next}</span>}
        {v.tag && <span className={cx('sch-mini-tag', v.lastDay && 'is-last')}>{v.tag}</span>}
      </a>
    </li>
  );
}

export function HomeSchemes() {
  const may = maySeeSchemes(useMe().role);
  const q = useAccountQuery(may ? '/schemes?tab=active' : null, SchemesResponse);
  const cards = q.state === 'ok' && q.data ? homeSchemes(q.data.schemes) : [];
  if (!may || cards.length === 0) return null;
  return (
    <section className="mod sch-home" aria-labelledby="h-sch-home">
      <SectionHeader
        id="h-sch-home"
        title={SCHEME_WORDS.homeTitle}
        href="#schemes"
        linkLabel={SCHEME_WORDS.seeAll}
      />
      {/* owner 11-12-2026: compact cards in a row (the long cards looked "big and bulky") */}
      <ul className="sch-mini-row">
        {cards.map((c) => (
          <SchemeMiniItem key={c.code} card={c} />
        ))}
      </ul>
    </section>
  );
}

/** You > Schemes: the store's schemes, Active and Ended. */
export function SchemesPage() {
  const may = maySeeSchemes(useMe().role);
  const [tab, setTab] = useState<'active' | 'ended'>('active');
  const q = useAccountQuery(may ? `/schemes?tab=${tab}` : null, SchemesResponse);
  const cards = q.state === 'ok' ? (q.data?.schemes ?? []) : [];
  useEffect(() => {
    if (q.state === 'ok' && tab === 'active') recordUsage('scheme_progress_view');
  }, [q.state, tab]);
  return (
    <section className="page sch-page" aria-labelledby="t-schemes">
      <div className="page-head">
        <a className="dd-back" href="#account">
          <Icon name="chevron" size={16} className="flip" />
          You
        </a>
        <h1 id="t-schemes" className="page-title" tabIndex={-1}>
          {SCHEME_WORDS.youTitle}
        </h1>
      </div>
      <div className="chips" role="group" aria-label="Schemes">
        {(['active', 'ended'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className="chip"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {t === 'active' ? SCHEME_WORDS.active : SCHEME_WORDS.ended}
          </button>
        ))}
      </div>
      {!may ? (
        <p className="empty">{SCHEME_WORDS.gone}</p>
      ) : q.state === 'loading' ? (
        <Skeleton rows={3} className="skel-cards" />
      ) : q.state === 'stale' ? (
        <p className="empty">{SCHEME_WORDS.stale}</p>
      ) : q.state === 'error' || q.state === 'not_found' || q.state === 'not_synced' ? (
        <div className="acct-notice bad" role="status">
          <p>{SCHEME_WORDS.loadError}</p>
          <button type="button" className="link" onClick={q.retry}>
            {SCHEME_WORDS.retry}
          </button>
        </div>
      ) : cards.length === 0 ? (
        <p className="empty">
          {tab === 'active' ? SCHEME_WORDS.emptyActive : SCHEME_WORDS.emptyEnded}
        </p>
      ) : (
        <ul className="sch-grid">
          {cards.map((c) => (
            <SchemeCardItem key={c.code} card={c} />
          ))}
        </ul>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}

/**
 * A scheme: what it gives and how far the store is, what to buy (each product opens its page),
 * the reward, the terms and the tracking of each IN and GR counted (SchemeDetail.tsx, v2).
 */
export function SchemePage({ code }: { code: string }) {
  const may = maySeeSchemes(useMe().role);
  const q = useAccountQuery(may ? `/schemes/${code}?page=1&pageSize=24` : null, SchemeResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!d || seen.current) return;
    seen.current = true;
    if (SCHEME_USAGE_CODE.test(d.code)) recordUsage('scheme_view', d.code);
  }, [d]);
  return (
    <section className="page sch-page sch-detail" aria-labelledby="t-scheme">
      <div className="page-head">
        <a className="dd-back" href="#schemes">
          <Icon name="chevron" size={16} className="flip" />
          {SCHEME_WORDS.back}
        </a>
      </div>
      {!may || q.state === 'not_found' ? (
        <p className="empty">{SCHEME_WORDS.gone}</p>
      ) : q.state === 'stale' ? (
        <p className="empty">{SCHEME_WORDS.stale}</p>
      ) : (
        <AccountNotice q={q} loading={<Skeleton rows={4} />} />
      )}
      {d && <SchemeDetailView d={d} code={code} />}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}

/** The product page: the live schemes naming this product, as the slot's line (Amazon's bar). */
export function ProductSchemes({ id, line = false }: { id: string; line?: boolean }) {
  const may = maySeeSchemes(useMe().role);
  const q = useAccountQuery(may ? `/schemes/for-item/${id}` : null, SchemesForItemResponse);
  // Biggest reward first (the server's order), two lines, then "+N more schemes" (ruling 07-12-2026).
  const lines = productSchemeLines(q.state === 'ok' && q.data ? q.data.schemes : []);
  const chips = lines.shown;
  if (!may || chips.length === 0) return null;
  // Web product page: the best scheme as ONE compact line under the price
  if (line) {
    const c = chips[0]!;
    const left = daysLeftText(c.daysLeft, 'active');
    const rest = (q.state === 'ok' && q.data ? q.data.schemes.length : 1) - 1;
    return (
      <p className="pp-scheme">
        <a href={`#scheme/${c.code}`}>
          {SCHEME_WORDS.chipPrefix}: {c.chipText}
          {left ? ` · ${left}` : ''} <span aria-hidden="true">›</span>
        </a>
        {rest > 0 && (
          <>
            {' '}
            <a className="pp-scheme-more" href="#schemes">
              +{rest} more {rest === 1 ? 'scheme' : 'schemes'}
            </a>
          </>
        )}
      </p>
    );
  }
  return (
    <div className="sch-chips">
      {chips.map((c) => (
        <SchemeProgress
          key={c.code}
          scheme={{
            title: `${SCHEME_WORDS.chipPrefix}: ${c.chipText}`,
            progress: c.fraction,
            sub: [c.title, daysLeftText(c.daysLeft, 'active')].filter(Boolean).join(' · '),
            href: `#scheme/${c.code}`,
          }}
        />
      ))}
      {lines.more && (
        <a className="sch-chips-more" href="#schemes">
          {lines.more}
        </a>
      )}
    </div>
  );
}

/**
 * The cart's scheme banner (Amazon's "Shop for ₹X more"): the best hint of the stored cart, with
 * the bar. Asked again when the cart changes; a failed or empty answer shows nothing.
 */
export function CartSchemeBanner({ signature }: { signature: string }) {
  const may = maySeeSchemes(useMe().role);
  const [hint, setHint] = useState<SchemeCartHint | null>(null);
  useEffect(() => {
    if (!may) return;
    let live = true;
    apiPost('/schemes/cart-hint', {}, SchemeCartHintResponse).then(
      (r) => live && setHint(cartHintFor(r.data.hints)),
      () => live && setHint(null),
    );
    return () => {
      live = false;
    };
  }, [may, signature]);
  if (!may || hint === null) return null;
  return (
    <SchemeProgress
      scheme={{
        title: cartHintView(hint).title,
        progress: hint.fraction,
        sub: cartHintView(hint).sub,
        href: `#scheme/${hint.schemeCode}`,
      }}
    />
  );
}

/** At most one scheme pop-up per page load (the web's "app open"). */
const gate = createPopupGate();
/**
 * The one ask of this page load and the store it was for. A host mounted again for the same store
 * (React StrictMode mounts twice on the dev server) shows the same answer instead of losing it;
 * another store (a switch) gets nothing, as one pop-up per open allows (test 07-12-2026).
 */
let ask: { firm: string; popup: Promise<SchemePopup | null> } | null = null;
/** Tests: a fresh page load. */
export const resetPopupGate = (): void => {
  gate.reset();
  ask = null;
};

/** The scheme pop-up: asked once when the signed-in page opens; closing it marks it seen. */
export function SchemePopupHost() {
  const me = useMe();
  const may = maySeeSchemes(me.role);
  const firm = me.firm.id;
  const [popup, setPopup] = useState<SchemePopup | null>(null);
  useEffect(() => {
    if (!may) return;
    if (ask === null) {
      if (!gate.claim()) return;
      ask = {
        firm,
        popup: apiGet('/schemes/popups', SchemePopupsResponse).then(
          (r) => r.data.popup,
          () => null,
        ),
      };
    } else if (ask.firm !== firm) return;
    let live = true;
    void ask.popup.then((p) => live && setPopup(p));
    return () => {
      live = false;
    };
  }, [may, firm]);
  const seen = (p: SchemePopup) => {
    // dismissed: a later mount in this open shows nothing
    ask = { firm, popup: Promise.resolve(null) };
    setPopup(null);
    void apiPost(popupSeenPath(p.id), {}, z.unknown()).catch(() => undefined);
  };
  useEffect(() => {
    if (popup === null) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && seen(popup);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [popup]);
  if (popup === null) return null;
  return (
    <div className="sch-pop-back" onClick={() => seen(popup)}>
      <div
        className="sch-pop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sch-pop-t"
        onClick={(e) => e.stopPropagation()}
      >
        {popup.photo ? (
          <SchemeThumb photo={popup.photo} className="sch-pop-photo" size="full" fit />
        ) : (
          <span className="sch-pop-ic" aria-hidden="true">
            <Icon name="percent" size={28} />
          </span>
        )}
        <h2 id="sch-pop-t" className="sch-pop-title">
          {popup.title}
        </h2>
        <p className="sch-pop-body">{popup.body}</p>
        <a className="btn primary" href={`#scheme/${popup.link.code}`} onClick={() => seen(popup)}>
          <span className="btn-label">{SCHEME_WORDS.popupOpen}</span>
        </a>
        <button type="button" className="btn act" onClick={() => seen(popup)}>
          {SCHEME_WORDS.popupClose}
        </button>
      </div>
    </div>
  );
}
