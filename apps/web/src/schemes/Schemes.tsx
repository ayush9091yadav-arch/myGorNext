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
  createPopupGate,
  daysLeftText,
  homeSchemes,
  ledgerLineLabel,
  ledgerLineView,
  maySeeSchemes,
  popupSeenPath,
  schemeCardView,
  schemeRupees,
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
export function SchemeCardItem({ card }: { card: SchemeCard }) {
  const v = schemeCardView(card);
  return (
    <li className="sch-card-li">
      <a
        className={cx('sch-card', v.status !== 'active' && 'is-quiet')}
        href={`#scheme/${v.code}`}
        aria-label={v.label}
      >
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
      <ul className="sch-grid">
        {cards.map((c) => (
          <SchemeCardItem key={c.code} card={c} />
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

/** More of the "what to buy" list: one page of products, asked for as it is wanted. */
function MoreItems({ code, page }: { code: string; page: number }) {
  const q = useAccountQuery(`/schemes/${code}?page=${page}&pageSize=24`, SchemeResponse);
  if (q.state !== 'ok' || !q.data) return q.state === 'loading' ? <Skeleton rows={2} /> : null;
  return <ItemRows items={q.data.items.items} />;
}

function ItemRows({
  items,
}: {
  items: { productId: string; name: string; brand: string; model: string | null }[];
}) {
  return (
    <>
      {items.map((i) => (
        <li key={i.productId}>
          <a className="sch-item" href={`#product/${i.productId}`}>
            <span className="sch-item-name">{i.name}</span>
            <span className="sch-item-sub">
              {i.brand}
              {i.model ? `, ${i.model}` : ''}
            </span>
            <Icon name="chevron" size={16} />
          </a>
        </li>
      ))}
    </>
  );
}

/**
 * A scheme: what it gives and how far the store is, what to buy (each product opens its page),
 * the rewards, the terms and the full tracking table of each IN and GR counted.
 */
export function SchemePage({ code }: { code: string }) {
  const may = maySeeSchemes(useMe().role);
  const q = useAccountQuery(may ? `/schemes/${code}?page=1&pageSize=24` : null, SchemeResponse);
  const [pages, setPages] = useState(1);
  const d = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!d || seen.current) return;
    seen.current = true;
    if (SCHEME_USAGE_CODE.test(d.code)) recordUsage('scheme_view', d.code);
  }, [d]);
  const v = d ? schemeCardView(d) : null;
  const p = d?.progress;
  const total = d?.items.total ?? 0;
  const shown = (d?.items.items.length ?? 0) + (pages - 1) * 24;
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
      {d && v && p && (
        <>
          <section className="mod sch-hero" aria-label="Progress">
            <div className="sch-top">
              <h1 id="t-scheme" className="sch-h1" tabIndex={-1}>
                {d.title}
              </h1>
              {v.pill && <span className="sch-pill">{v.pill}</span>}
            </div>
            <p className="sch-headline">{v.headline}</p>
            <Bar value={v.bar} label={d.title} />
            {v.gap && <p className="sch-gap">{v.gap}</p>}
            <dl className="sch-facts">
              <div>
                <dt>Counted so far</dt>
                <dd>
                  {p.units} {p.units === 1 ? 'unit' : 'units'}
                  {d.kind === 'target_slab' && d.slabs.some((s) => s.fromValue !== null)
                    ? `, ${schemeRupees(p.value)}`
                    : ''}
                </dd>
              </div>
              {d.kind === 'buy_x_get_y' && (
                <div>
                  <dt>Rewards earned</dt>
                  <dd>{p.blocksDone}</dd>
                </div>
              )}
              <div>
                <dt>{v.status === 'ended' ? 'Ended' : 'Period'}</dt>
                <dd>
                  {v.validity}
                  {v.daysLeft && (
                    <span className={cx('sch-days', v.urgent && 'is-urgent')}> · {v.daysLeft}</span>
                  )}
                </dd>
              </div>
              {v.earned && (
                <div>
                  <dt>Credit note</dt>
                  <dd>
                    {v.earned}
                    {p.adjustedAmount > 0 && (
                      <span className="sch-adj">
                        {' '}
                        ({schemeRupees(p.adjustedAmount)} adjusted for returns)
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            {v.reward && <p className="sch-reward">{v.reward}</p>}
            {d.limit.scope !== 'none' && d.limit.units !== null && (
              <p className="sch-limit">
                {SCHEME_WORDS.limit}: up to {d.limit.units}
                {d.limit.counts === 'orders' ? ' orders' : ''}
                {d.limit.scope === 'per_partner_product' ? ' per product' : ''}
              </p>
            )}
            {d.letterUrl && (
              <a
                className="sch-letter"
                href={d.letterUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {SCHEME_WORDS.readLetter}
              </a>
            )}
          </section>

          {d.slabs.length > 0 && (
            <section className="mod" aria-labelledby="h-sch-slabs">
              <SectionHeader id="h-sch-slabs" title={SCHEME_WORDS.slabs} />
              <ul className="sch-slabs">
                {d.slabs.map((s) => (
                  <li key={s.label} className={cx(s.reached && 'is-reached')}>
                    <span className="sch-slab-label">{s.label}</span>
                    <span className="sch-slab-reward">{s.reward}</span>
                    {s.reached && (
                      <span className="sch-slab-ok">
                        <Icon name="check" size={16} />
                        Reached
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="mod" aria-labelledby="h-sch-items">
            <SectionHeader id="h-sch-items" title={SCHEME_WORDS.whatToBuy} />
            {total === 0 ? (
              <p className="empty">Products for this scheme are not in the shop right now.</p>
            ) : (
              <>
                <ul className="sch-items">
                  <ItemRows items={d.items.items} />
                  {Array.from({ length: pages - 1 }, (_, i) => (
                    <MoreItems key={i + 2} code={code} page={i + 2} />
                  ))}
                </ul>
                {shown < total && (
                  <button
                    type="button"
                    className="btn act sch-more"
                    onClick={() => setPages((n) => n + 1)}
                  >
                    {SCHEME_WORDS.more} ({total - shown})
                  </button>
                )}
              </>
            )}
          </section>

          <section className="mod" aria-labelledby="h-sch-track">
            <SectionHeader id="h-sch-track" title={SCHEME_WORDS.tracking} />
            <p className="sch-note">{SCHEME_WORDS.trackingNote}</p>
            {d.lines.length === 0 ? (
              <p className="empty">{SCHEME_WORDS.trackingEmpty}</p>
            ) : (
              <div className="sch-table-wrap">
                <table className="sch-table">
                  <caption className="sr-only">{SCHEME_WORDS.tracking}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Document</th>
                      <th scope="col">What happened</th>
                      <th scope="col" className="num">
                        Units
                      </th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.lines.map((l, i) => {
                      const r = ledgerLineView(l);
                      return (
                        <tr key={i} aria-label={ledgerLineLabel(l)}>
                          <td>{r.date}</td>
                          <td>{r.doc}</td>
                          <td>
                            <span className={cx('sch-effect', `is-${r.tone}`)}>{r.label}</span>
                          </td>
                          <td className="num">{r.units ?? ''}</td>
                          <td className="num">{r.amount ?? ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {d.terms.length > 0 && (
            <section className="mod" aria-labelledby="h-sch-terms">
              <SectionHeader id="h-sch-terms" title={SCHEME_WORDS.terms} />
              <ul className="sch-terms">
                {d.terms.map((t) => (
                  <li key={t}>{t}</li>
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

/** The product page: the live schemes naming this product, as the slot's line (Amazon's bar). */
export function ProductSchemes({ id }: { id: string }) {
  const may = maySeeSchemes(useMe().role);
  const q = useAccountQuery(may ? `/schemes/for-item/${id}` : null, SchemesForItemResponse);
  const chips = q.state === 'ok' && q.data ? q.data.schemes.slice(0, 2) : [];
  if (!may || chips.length === 0) return null;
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
        title: hint.text,
        progress: hint.fraction,
        sub: hint.title,
        href: `#scheme/${hint.schemeCode}`,
      }}
    />
  );
}

/** At most one scheme pop-up per page load (the web's "app open"). */
const gate = createPopupGate();
/** Tests: a fresh page load. */
export const resetPopupGate = (): void => gate.reset();

/** The scheme pop-up: asked once when the signed-in page opens; closing it marks it seen. */
export function SchemePopupHost() {
  const may = maySeeSchemes(useMe().role);
  const [popup, setPopup] = useState<SchemePopup | null>(null);
  useEffect(() => {
    if (!may || !gate.claim()) return;
    let live = true;
    apiGet('/schemes/popups', SchemePopupsResponse).then(
      (r) => live && setPopup(r.data.popup),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [may]);
  const seen = (p: SchemePopup) => {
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
        <span className="sch-pop-ic" aria-hidden="true">
          <Icon name="percent" size={28} />
        </span>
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
