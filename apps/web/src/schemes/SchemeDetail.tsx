import { useEffect, useRef, useState } from 'react';
import {
  ProductResponse,
  SCHEME_KIND_LOOK,
  SCHEME_ITEMS_FIRST,
  SCHEME_PAGE_WORDS,
  SCHEME_WORDS,
  SchemeResponse,
  blockMeter,
  freeItemProductId,
  ledgerDays,
  ledgerLineLabel,
  productPath,
  rewardBadges,
  rewardCardView,
  schemeCardView,
  schemeCountdown,
  schemeIcon,
  schemePhotosOf,
  schemeRupees,
  schemeShoppable,
  schemeStats,
  schemeTags,
  schemeTeaser,
  slabTrack,
  supportView,
  type SchemeDetail,
  type SchemeItemView,
  type SchemeLineEffect,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { Photo, ProductCard, productGlyph } from '../catalogue/ProductCard';
import { SchemeGallery } from './SchemePhotos';
import './scheme-detail.css';

/**
 * The scheme page, v2 (owner 04-12-2026: "opening a scheme page should be very nice, it looks
 * bland"). A hero in the kind's tone (amber for buy X get Y, blue for a target, green for price
 * support) with the countdown and what the scheme gives; the progress drawn for its kind (a block
 * meter, a slab track, the support on the bills); compact figures; the reward with its status;
 * product cards; the tracking as a timeline by day; the terms folded. Every figure is the API's.
 */

type View = ReturnType<typeof schemeCardView>;

const EFFECT_ICON: Readonly<Record<SchemeLineEffect, IconName>> = {
  counted: 'invoice',
  returned: 'goodsReturn',
  free_piece: 'gift',
  earned: 'creditNote',
  adjusted: 'creditNote',
};

export function SchemeDetailView({ d, code }: { d: SchemeDetail; code: string }) {
  const v = schemeCardView(d);
  const reward = rewardCardView(d);
  const shoppable = schemeShoppable(d);
  const itemsRef = useRef<HTMLElement>(null);
  const shopNow = () => {
    const el = itemsRef.current;
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };
  const ctaHidden = useInView(itemsRef);
  return (
    <div className={cx('sch-tone', `tone-${SCHEME_KIND_LOOK[d.kind].tone}`)}>
      <Hero d={d} v={v} />
      <div className="sch-cols">
        <div className="sch-main">
          <section
            ref={itemsRef}
            className="mod sch-buy"
            aria-labelledby="h-sch-items"
            id="sch-items"
          >
            <div className="sec-head">
              <h2 id="h-sch-items" className="sec-title" tabIndex={-1}>
                {SCHEME_WORDS.whatToBuy}
              </h2>
              {d.items.total > 0 && (
                <span className="sch-count-note">
                  {d.items.total} {d.items.total === 1 ? 'product' : 'products'}
                </span>
              )}
            </div>
            <WhatToBuy d={d} code={code} />
          </section>
          <Tracking d={d} />
        </div>
        <div className="sch-side">
          {reward && (
            <section className={cx('mod sch-rw', `is-${reward.status}`)} aria-labelledby="h-sch-rw">
              <div className="sch-rw-head">
                <h2 id="h-sch-rw" className="sec-title">
                  {SCHEME_PAGE_WORDS.yourReward}
                </h2>
                <span className={cx('sch-status', `is-${reward.status}`)}>
                  <Icon name={reward.status === 'pending' ? 'clock' : 'check'} size={14} />
                  {reward.pill}
                </span>
              </div>
              <div className="sch-rw-body">
                <span className="sch-rw-ic" aria-hidden="true">
                  <Icon name={schemeIcon(d)} size={22} />
                </span>
                <div className="sch-rw-text">
                  {reward.choice && <p className="sch-rw-choice">{reward.choice}</p>}
                  {reward.what && <p className="sch-rw-what">{reward.what}</p>}
                  {reward.waiting && <p className="sch-rw-wait">{reward.waiting}</p>}
                </div>
              </div>
            </section>
          )}
          <Terms d={d} />
        </div>
      </div>
      {shoppable && (
        <div className={cx('sch-cta', ctaHidden && 'is-away')} aria-hidden={ctaHidden || undefined}>
          <button
            type="button"
            className="btn primary"
            onClick={shopNow}
            tabIndex={ctaHidden ? -1 : undefined}
          >
            <Icon name="shop" size={20} />
            <span className="btn-label">{SCHEME_PAGE_WORDS.shopCta}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** True while the element is on screen (the CTA steps aside then); false without the API. */
function useInView(ref: { current: HTMLElement | null }): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOn(Boolean(e?.isIntersecting)), {
      rootMargin: '0px 0px -80px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return on;
}

// ---------------------------------------------------------------- hero

function Hero({ d, v }: { d: SchemeDetail; v: View }) {
  const cd = schemeCountdown(d);
  const tags = schemeTags(d);
  const icon = schemeIcon(d);
  const freeId = freeItemProductId(d);
  const free = useAccountQuery(freeId ? productPath(freeId) : null, ProductResponse);
  const freePhoto = free.state === 'ok' ? (free.data?.photo?.id ?? null) : null;
  const stats = schemeStats(d);
  return (
    <section
      className={cx('mod sch-hero2', d.status !== 'active' && 'is-quiet')}
      aria-labelledby="t-scheme"
    >
      <SchemeGallery photos={schemePhotosOf(d)} title={d.title} />
      <div className="sch-band">
        <span className="sch-band-art" aria-hidden="true">
          <Icon name={icon} size={120} />
        </span>
        <h1 id="t-scheme" className="sch-h1" tabIndex={-1}>
          {d.title}
        </h1>
        <div className="sch-band-row">
          <span className={cx('sch-clock', `is-${cd.tone}`)}>
            <Icon name={cd.tone === 'paused' ? 'pause' : 'clock'} size={16} />
            {cd.text}
          </span>
          <ul className="sch-tags" aria-label="About this scheme">
            {tags.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
      <div className="sch-hero-grid">
        <div className="sch-hero-a">
          <div className="sch-teaser">
            {freePhoto ? (
              <Photo id={freePhoto} alt="" className="sch-teaser-ph" />
            ) : (
              <span className="sch-teaser-ic" aria-hidden="true">
                <Icon name={icon} size={28} />
              </span>
            )}
            <p className="sch-teaser-text">
              <strong>{schemeTeaser(d)}</strong>
              <span>{v.validity}</span>
            </p>
          </div>
          {stats.length > 0 && (
            <dl className="sch-stats">
              {stats.map((s) => (
                <div key={s.key} className={cx('sch-stat', `is-${s.tone}`)}>
                  <dt>{s.label}</dt>
                  <dd>
                    <span className="sch-stat-v">{s.value}</span>
                    {s.sub && <span className="sch-stat-sub">{s.sub}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {d.limit.scope !== 'none' && d.limit.units !== null && (
            <p className="sch-limit">
              {SCHEME_WORDS.limit}: up to {d.limit.units}
              {d.limit.counts === 'orders' ? ' orders' : ''}
              {d.limit.scope === 'per_partner_product' ? ' per product' : ''}
            </p>
          )}
          {d.letterUrl && (
            <a className="sch-letter" href={d.letterUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="letter" size={18} />
              {SCHEME_WORDS.readLetter}
            </a>
          )}
        </div>
        <div className="sch-hero-b">
          <Progress d={d} v={v} />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- progress by kind

function Progress({ d, v }: { d: SchemeDetail; v: View }) {
  const note =
    d.status === 'paused'
      ? SCHEME_PAGE_WORDS.pausedNote
      : d.status === 'ended'
        ? SCHEME_PAGE_WORDS.endedNote
        : null;
  const m = blockMeter(d);
  if (m) {
    const b = rewardBadges(m.done);
    return (
      <div className="sch-vis">
        <p className="sch-big">{v.gap ?? note}</p>
        <div
          className={cx('sch-meter', m.cells === null && 'is-bar')}
          role="progressbar"
          aria-label="This block"
          aria-valuemin={0}
          aria-valuemax={m.size}
          aria-valuenow={m.filled}
          aria-valuetext={m.label}
        >
          {m.cells === null ? (
            <span
              className="sch-meter-fill"
              style={{ width: `${Math.round(m.fraction * 100)}%` }}
            />
          ) : (
            Array.from({ length: m.cells }, (_, i) => (
              <span
                key={i}
                className={cx('sch-cell', i < m.filled && 'is-on', i === m.size - 1 && 'is-goal')}
              >
                {i === m.size - 1 && <Icon name={schemeIcon(d)} size={16} />}
              </span>
            ))
          )}
        </div>
        <div className="sch-meter-foot">
          <span>
            {m.filled} of {m.size} in this block
          </span>
          {m.doneText && (
            <span className="sch-badges">
              <span className="sch-badge-row" aria-hidden="true">
                {Array.from({ length: b.shown }, (_, i) => (
                  <span key={i} className="sch-badge">
                    <Icon name={schemeIcon(d)} size={14} />
                  </span>
                ))}
                {b.more > 0 && <span className="sch-badge is-more">+{b.more}</span>}
              </span>
              <strong>{m.doneText}</strong>
            </span>
          )}
        </div>
      </div>
    );
  }
  const track = slabTrack(d);
  const sup = supportView(d);
  return (
    <div className="sch-vis">
      {sup && (
        <div className="sch-support">
          <p className="sch-support-fig">
            <span className="sch-support-amt">
              {sup.perUnit === null ? `Up to ${schemeRupees(sup.best)}` : schemeRupees(sup.perUnit)}
            </span>
            <span className="sch-support-unit">off every unit</span>
          </p>
          {d.status === 'active' && (
            <span className="sch-onbill">
              <Icon name="check" size={16} />
              {SCHEME_PAGE_WORDS.onBill}
            </span>
          )}
        </div>
      )}
      {track && (
        <>
          {!sup && <p className="sch-big">{track.gapText}</p>}
          {track.nextReward && (
            <p className="sch-big-sub">
              {sup ? `${track.gapText} for ` : 'for the next slab: '}
              <strong>{track.nextReward}</strong>
            </p>
          )}
          <div
            className="sch-track"
            role="progressbar"
            aria-label="Slabs"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(track.pos * 100)}
            aria-valuetext={track.label}
          >
            <span className="sch-track-rail" aria-hidden="true">
              <span className="sch-track-fill" style={{ width: `${track.pos * 100}%` }} />
              {track.stops
                .filter((s) => s.mark)
                .map((s) => (
                  <span
                    key={s.at}
                    className={cx('sch-stop', s.reached && 'is-on', s.next && 'is-next')}
                    style={{ left: `${s.pos * 100}%` }}
                  >
                    {s.reached && <Icon name="check" size={12} />}
                  </span>
                ))}
              <span className="sch-you" style={{ left: `${track.pos * 100}%` }}>
                <span>{track.haveText}</span>
              </span>
            </span>
            <span className="sch-track-marks" aria-hidden="true">
              {track.stops
                .filter((s) => s.mark)
                .map((s) => (
                  <span key={s.at} style={{ left: `${s.pos * 100}%` }}>
                    {s.short}
                  </span>
                ))}
            </span>
          </div>
          <ol className="sch-ladder" aria-label={SCHEME_WORDS.slabs}>
            {track.stops.map((s) => (
              <li key={s.at} className={cx(s.reached && 'is-on', s.next && 'is-next')}>
                <span className="sch-ladder-dot" aria-hidden="true">
                  {s.reached ? <Icon name="check" size={14} /> : <Icon name="trophy" size={14} />}
                </span>
                <span className="sch-ladder-from">{s.from}</span>
                <strong className="sch-ladder-rw">{s.reward}</strong>
                {(s.reached || s.next) && (
                  <span className="sch-ladder-tag">{s.reached ? 'Reached' : 'Next'}</span>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {note && <p className="sch-vis-note">{note}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- what to buy

/** One scheme product as the shop's own card (photo, name, model, price); a plain row until it loads. */
function SchemeProduct({ item }: { item: SchemeItemView }) {
  const q = useAccountQuery(productPath(item.productId), ProductResponse);
  if (q.state === 'ok' && q.data) return <ProductCard p={q.data} />;
  return (
    <li className="pc sch-pc">
      <a href={`#product/${item.productId}`}>
        <span className="pc-art">
          <Photo id={item.photo?.id} alt="" glyph={productGlyph(item.name)} />
        </span>
        <span className="pc-name">{item.name}</span>
        <span className="pc-model">
          {item.brand}
          {item.model ? `, ${item.model}` : ''}
        </span>
      </a>
    </li>
  );
}

function ItemRows({ items }: { items: readonly SchemeItemView[] }) {
  return (
    <>
      {items.map((i) => (
        <li key={i.productId}>
          <a className="sch-item" href={`#product/${i.productId}`}>
            <span className="sch-item-art" aria-hidden="true">
              <Photo id={i.photo?.id} alt="" glyph={productGlyph(i.name)} />
            </span>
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

function MoreItems({ code, page }: { code: string; page: number }) {
  const q = useAccountQuery(`/schemes/${code}?page=${page}&pageSize=24`, SchemeResponse);
  if (q.state !== 'ok' || !q.data) return q.state === 'loading' ? <Skeleton rows={2} /> : null;
  return <ItemRows items={q.data.items.items} />;
}

function WhatToBuy({ d, code }: { d: SchemeDetail; code: string }) {
  const [all, setAll] = useState(false);
  const [pages, setPages] = useState(1);
  const total = d.items.total;
  if (total === 0)
    return <p className="empty">Products for this scheme are not in the shop right now.</p>;
  const first = d.items.items.slice(0, SCHEME_ITEMS_FIRST);
  const rest = d.items.items.slice(SCHEME_ITEMS_FIRST);
  const shown = d.items.items.length + (pages - 1) * 24;
  return (
    <>
      <ul className="pgrid sch-pgrid" aria-label={SCHEME_WORDS.whatToBuy}>
        {first.map((i) => (
          <SchemeProduct key={i.productId} item={i} />
        ))}
      </ul>
      {total > first.length &&
        (all ? (
          <>
            <ul className="sch-items" aria-label="More products">
              <ItemRows items={rest} />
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
        ) : (
          <button type="button" className="btn act sch-more" onClick={() => setAll(true)}>
            {SCHEME_PAGE_WORDS.seeAll(total)}
            <Icon name="down" size={16} />
          </button>
        ))}
    </>
  );
}

// ---------------------------------------------------------------- tracking

function Tracking({ d }: { d: SchemeDetail }) {
  const days = ledgerDays(d.lines);
  return (
    <section className="mod sch-trk" aria-labelledby="h-sch-track">
      <div className="sec-head">
        <h2 id="h-sch-track" className="sec-title">
          {SCHEME_WORDS.tracking}
        </h2>
      </div>
      <p className="sch-note">{SCHEME_WORDS.trackingNote}</p>
      {days.length === 0 ? (
        <p className="sch-trk-empty">{SCHEME_WORDS.trackingEmpty}</p>
      ) : (
        <ol className="sch-tl" aria-label={SCHEME_WORDS.tracking}>
          {days.map((day) => (
            <li key={day.date} className="sch-day">
              <h3 className="sch-day-h">{day.label}</h3>
              <ul className="sch-day-lines">
                {day.lines.map(({ line, view }, i) => (
                  <li
                    key={i}
                    className={cx('sch-ev', `is-${view.tone}`, `fx-${line.effect}`)}
                    aria-label={ledgerLineLabel(line)}
                  >
                    <span className="sch-ev-ic" aria-hidden="true">
                      <Icon name={EFFECT_ICON[line.effect]} size={16} />
                    </span>
                    <span className="sch-ev-what">
                      <span className="sch-ev-label">{view.label}</span>
                      <span className="sch-ev-doc">{view.doc}</span>
                    </span>
                    <span className="sch-ev-num">
                      {view.units && <span>{view.units}</span>}
                      {view.amount && (
                        <span>
                          {view.tone === 'minus' ? '−' : ''}
                          {view.amount}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- terms

function Terms({ d }: { d: SchemeDetail }) {
  if (d.terms.length === 0) return null;
  return (
    <section className="mod sch-terms2" aria-labelledby="h-sch-terms">
      <details>
        <summary>
          <h2 id="h-sch-terms" className="sec-title">
            {SCHEME_WORDS.terms}
          </h2>
          <span className="sch-count-note">{SCHEME_PAGE_WORDS.termsCount(d.terms.length)}</span>
          <Icon name="down" size={18} className="sch-sum-ic" />
        </summary>
        <ul className="sch-terms">
          {d.terms.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
