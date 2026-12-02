import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CARD_W,
  EXPLAIN_STRINGS,
  bankLogo,
  brandLogo,
  brandLogoPath,
  customerOffers,
  explainOffers,
  explainShareText,
  layoutExplainCard,
  upiLogo,
  type ExplainOffer,
  type ExplainView,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { BrandLogo, artSrc } from './BrandLogo';
import { useMe } from '../session';
import { recordUsage } from '../usage';
import { photoSrc } from './useCatalogue';
import './explainer.css';

/*
 * Ruling 416 (owner 23-11-2026): "Explain to customer". A clean customer-facing view of a brand
 * offer (built by @mygronext/shared explainOffers), with the dealer's own controls above it.
 * The typed selling price lives in this component's state only: it is never sent anywhere,
 * never stored, and shown to the customer only with "Show my price". No GroNext price, ever:
 * the view is given the product's name and photo, nothing else.
 */

const S = EXPLAIN_STRINGS.en;

type Product = { name: string; photo: { id: string } | null } | null;

/** "Explain to customer" (the product page's offers, the offer page). */
export function ExplainButton({ offers, product }: { offers: ExplainOffer[]; product: Product }) {
  const [open, setOpen] = useState(false);
  if (customerOffers(offers).length === 0) return null;
  return (
    <>
      <button type="button" className="btn act xp-open" onClick={() => setOpen(true)}>
        <Icon name="info" size={16} />
        {S.button}
      </button>
      {open && <OfferExplainer offers={offers} product={product} onClose={() => setOpen(false)} />}
    </>
  );
}

const record = (kind: 'offer_explain_view' | 'offer_explain_share', ids: readonly string[]) => {
  for (const id of ids) recordUsage(kind, id);
};

export function OfferExplainer({
  offers,
  product,
  onClose,
}: {
  offers: ExplainOffer[];
  product: Product;
  onClose: () => void;
}) {
  const me = useMe();
  const [price, setPrice] = useState('');
  const [showPrice, setShowPrice] = useState(false);
  const [showFirm, setShowFirm] = useState(true);
  // owner 28-11: the offer may go with the product or on its own
  const [showProduct, setShowProduct] = useState(true);
  const [msg, setMsg] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const v = useMemo(
    () =>
      explainOffers({
        offers,
        product: product && showProduct ? { name: product.name, photo: product.photo } : null,
        sellingPrice: price,
        showPrice,
        firmName: me.firm.name,
        showFirm,
      }),
    [offers, product, price, showPrice, showFirm, showProduct, me.firm.name],
  );
  const ids = v.offerIds.join(',');

  useEffect(() => {
    record('offer_explain_view', ids.split(','));
  }, [ids]);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input')?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const copy = async () => {
    const ok = await copyText(explainShareText(v));
    setMsg(ok ? S.copied : '');
    if (ok) record('offer_explain_share', v.offerIds);
  };
  const shareIt = async () => {
    const r = await shareOffer(v);
    setMsg(r === 'copied' ? S.sharedByCopy : r === 'failed' ? S.imageFailed : '');
    if (r === 'shared' || r === 'copied') record('offer_explain_share', v.offerIds);
  };
  const download = async () => {
    const ok = await downloadImage(v);
    setMsg(ok ? '' : S.imageFailed);
    if (ok) record('offer_explain_share', v.offerIds);
  };

  return (
    <div className="xp-back" onClick={onClose}>
      <div
        ref={box}
        className="fsheet xp"
        role="dialog"
        aria-modal="true"
        aria-labelledby="xp-t"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fsheet-head">
          <h2 id="xp-t">{S.dialogTitle}</h2>
          <button type="button" className="fsheet-x" aria-label={S.close} onClick={onClose}>
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className="fsheet-body xp-body">
          <section className="xp-dealer" aria-label={S.dealerOnly}>
            <p className="xp-only">{S.dealerOnly}</p>
            <label className="xp-price">
              <span>{S.priceLabel}</span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={price}
                maxLength={14}
                onChange={(e) => setPrice(e.target.value)}
                aria-describedby="xp-hint"
              />
            </label>
            <p id="xp-hint" className="xp-hint">
              {S.priceHint}
            </p>
            {v.dealerNote.length > 0 && (
              <ul className="xp-note" aria-live="polite">
                {v.dealerNote.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            {product && (
              <label className="xp-tick">
                <input
                  type="checkbox"
                  checked={showProduct}
                  onChange={(e) => setShowProduct(e.target.checked)}
                />
                {S.showProduct}
              </label>
            )}
            <label className="xp-tick">
              <input
                type="checkbox"
                checked={showPrice}
                onChange={(e) => setShowPrice(e.target.checked)}
              />
              {S.showPrice}
            </label>
            <label className="xp-tick">
              <input
                type="checkbox"
                checked={showFirm}
                onChange={(e) => setShowFirm(e.target.checked)}
              />
              {S.showFirm}
            </label>
          </section>
          <p className="xp-cv">{S.customerView}</p>
          <CustomerCard v={v} />
        </div>
        <div className="fsheet-foot xp-foot">
          <p className="xp-msg" role="status">
            {msg}
          </p>
          <button type="button" className="btn act xp-img" onClick={() => void shareIt()}>
            <Icon name="share" size={16} />
            {S.share}
          </button>
          <button type="button" className="btn act" onClick={() => void download()}>
            <Icon name="download" size={16} />
            {S.downloadImage}
          </button>
          <button type="button" className="btn act" onClick={() => void copy()}>
            {S.copyText}
          </button>
        </div>
      </div>
    </div>
  );
}

/** One bank (or UPI) as a small logo chip: the name is its alt text; no logo, the name as text. */
function Chip({ name, upi }: { name: string; upi?: boolean }) {
  const logo = upi ? upiLogo() : bankLogo(name);
  if (!logo) return <li className="xp-chip xp-chip-t">{name}</li>;
  return (
    <li className="xp-chip">
      <img
        src={logo.uri}
        alt={name}
        height={24}
        width={Math.round(24 * logo.aspect)}
        draggable={false}
      />
    </li>
  );
}

/** One benefit as a row: bank chips, the cashback (a small table with several slabs), the end. */
export function BenefitRow({ b }: { b: ExplainView['benefits'][number] }) {
  const pt = b.parts;
  if (pt === null)
    return (
      <li className="xp-row xp-row-plain">
        <span className="xp-tickmark" aria-hidden="true">
          <Icon name="check" size={14} />
        </span>
        <span>{b.text}</span>
      </li>
    );
  const chips = pt.upi ? (
    <ul className="xp-chips" aria-label={pt.lead}>
      <Chip name={S.upiName} upi />
    </ul>
  ) : pt.banks.length > 0 ? (
    <ul className="xp-chips" aria-label={pt.lead}>
      {pt.banks.map((n) => (
        <Chip key={n} name={n} />
      ))}
    </ul>
  ) : null;
  if (b.kind === 'emi')
    return (
      <li className="xp-row xp-row-emi">
        <span className="xp-emi-badge" aria-hidden="true">
          EMI
        </span>
        <div>
          <p className="xp-emi-title">{pt.lead}</p>
          {pt.months && <p className="xp-emi-months">{pt.months}</p>}
          {chips ?? (pt.on && <p className="xp-sub">{pt.on}</p>)}
          {pt.till && <p className="xp-till">{cap(pt.till)}</p>}
        </div>
      </li>
    );
  const multi = pt.slabs.length > 1;
  return (
    <li className="xp-row">
      <p className="xp-lead">{pt.lead}</p>
      {chips}
      {multi ? (
        <table className="xp-slabs">
          <thead>
            <tr>
              <th scope="col">{S.billFrom}</th>
              <th scope="col" />
              <th scope="col">{S.cashbackHead}</th>
            </tr>
          </thead>
          <tbody>
            {pt.slabs.map((sl) => (
              <tr key={`${sl.bill}|${sl.cashback}`} className={sl.applies ? 'on' : undefined}>
                <td>{sl.bill}</td>
                <td>
                  {sl.applies && (
                    <span className="xp-tag">
                      <Icon name="check" size={12} />
                      {S.appliesAtPrice}
                    </span>
                  )}
                </td>
                <td>{sl.cashback}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        pt.slabs[0] && (
          <div className={pt.slabs[0].applies ? 'xp-one on' : 'xp-one'}>
            <p className="xp-amount">
              {pt.slabs[0].cashback} <span>{S.cashbackHead.toLowerCase()}</span>
            </p>
            {pt.slabs[0].bill && <p className="xp-sub">{S.onBillsFrom(pt.slabs[0].bill)}</p>}
            {pt.slabs[0].applies && (
              <span className="xp-tag">
                <Icon name="check" size={12} />
                {S.appliesAtPrice}
              </span>
            )}
          </div>
        )
      )}
      {pt.note && <p className="xp-sub">{pt.note}</p>}
      {pt.till && <p className="xp-till">{cap(pt.till)}</p>}
    </li>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** What the customer sees (and what the image and the text carry). */
export function CustomerCard({ v }: { v: ExplainView }) {
  return (
    <article className="xp-card" aria-label="Customer view">
      <div className="xp-brandrow">
        {v.brandSlug && brandLogo(v.brandSlug) ? (
          <BrandLogo slug={v.brandSlug} box={{ w: 160, h: 44 }} fill={0.6} className="xp-logo" />
        ) : (
          <p className="xp-brand">{v.brand}</p>
        )}
      </div>
      {v.product ? (
        <div className="xp-top">
          {v.product.photoId && (
            <img className="xp-photo" src={photoSrc(v.product.photoId, 'full')} alt="" />
          )}
          <h3 className="xp-name">{v.product.name}</h3>
        </div>
      ) : (
        <h3 className="xp-name">{v.heading}</h3>
      )}
      {v.product && <p className="xp-heading">{v.heading}</p>}
      <ul className="xp-list">
        {v.benefits.map((b) => (
          <BenefitRow key={b.key} b={b} />
        ))}
      </ul>
      {v.priceBlock && (
        <div className="xp-ourprice">
          <p>{v.priceBlock.label}</p>
          <strong>{v.priceBlock.amount}</strong>
        </div>
      )}
      {v.valid && <p className="xp-valid">{v.valid}</p>}
      <p className="xp-terms">{v.terms}</p>
      {v.askAt && <p className="xp-shop">{v.askAt}</p>}
    </article>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
  }
  try {
    const t = document.createElement('textarea');
    t.value = text;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch {
    return false;
  }
}

// ---- the image card (canvas; no library; the layout is shared with the phone) ----

const FONT = 'Inter, "Segoe UI", Roboto, Arial, sans-serif';

/** A colour token from styles/tokens.css (the canvas cannot read var()); black if missing. */
const tok = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'black';

const loadImage = (src: string | null, ms = 4000): Promise<HTMLImageElement | null> =>
  new Promise((done) => {
    if (!src || typeof Image === 'undefined') return done(null);
    const img = new Image();
    const t = setTimeout(() => done(null), ms);
    img.onload = () => {
      clearTimeout(t);
      done(img);
    };
    img.onerror = () => {
      clearTimeout(t);
      done(null);
    };
    img.src = src;
  });

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** Draw the customer card on a canvas; null when the browser cannot. */
export async function drawExplainImage(v: ExplainView): Promise<HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const logo = v.brandSlug ? brandLogo(v.brandSlug) : null;
  const [photo, brand] = await Promise.all([
    loadImage(v.product?.photoId ? photoSrc(v.product.photoId, 'full') : null),
    loadImage(logo ? artSrc(brandLogoPath(logo.key, 'png')) : null),
  ]);
  const banks = new Map<string, HTMLImageElement | null>();
  const hrefs = new Set<string>();
  for (const b of v.benefits)
    for (const n of b.parts?.banks ?? []) {
      const l = bankLogo(n);
      if (l) hrefs.add(l.uri);
    }
  if (v.benefits.some((b) => b.parts?.upi)) {
    const u = upiLogo();
    if (u) hrefs.add(u.uri);
  }
  await Promise.all([...hrefs].map(async (h) => banks.set(h, await loadImage(h))));
  const P = {
    bg: tok('--card-bg'),
    band: tok('--btn-primary'),
    text: tok('--color-text'),
    muted: tok('--color-text-muted'),
    border: tok('--line-200'),
    rowBg: tok('--card-bg'),
    gold: tok('--btn-primary'),
    goldSoft: tok('--color-note-bg'),
    goldText: tok('--color-text'),
    green: tok('--btn-buy'),
    onGreen: tok('--btn-text'),
  };
  const measure = (t: string, size: number, weight: number) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    return ctx.measureText(t).width;
  };
  const L = layoutExplainCard(v, {
    measure,
    palette: P,
    photoAspect: photo ? photo.naturalWidth / photo.naturalHeight : null,
    brandAspect: brand ? brand.naturalWidth / brand.naturalHeight : null,
  });
  canvas.width = CARD_W;
  canvas.height = L.height;
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, CARD_W, L.height);
  const fit = (img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    const r = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const pw = img.naturalWidth * r;
    const ph = img.naturalHeight * r;
    try {
      ctx.drawImage(img, x + (w - pw) / 2, y + (h - ph) / 2, pw, ph);
    } catch {
      // a picture the browser will not draw: the card goes without it
    }
  };
  for (const o of L.ops) {
    if (o.t === 'rect') {
      if (o.fill === null && o.stroke === null) continue;
      roundRect(ctx, o.x, o.y, o.w, o.h, o.r);
      if (o.fill !== null) {
        ctx.fillStyle = o.fill;
        ctx.fill();
      }
      if (o.stroke !== null) {
        ctx.strokeStyle = o.stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    } else if (o.t === 'text') {
      ctx.font = `${o.weight} ${o.size}px ${FONT}`;
      ctx.fillStyle = o.fill;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = o.anchor === 'start' ? 'left' : o.anchor === 'end' ? 'right' : 'center';
      ctx.fillText(o.text, o.x, o.y);
    } else if (o.t === 'image') {
      const img = o.slot === 'photo' ? photo : o.slot === 'brand' ? brand : banks.get(o.href ?? '');
      if (img) fit(img, o.x, o.y, o.w, o.h);
    } else {
      ctx.fillStyle = o.fill;
      ctx.beginPath();
      ctx.arc(o.cx, o.cy, o.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = o.stroke;
      ctx.lineWidth = Math.max(2, o.r / 4);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(o.cx - o.r * 0.42, o.cy + o.r * 0.02);
      ctx.lineTo(o.cx - o.r * 0.1, o.cy + o.r * 0.36);
      ctx.lineTo(o.cx + o.r * 0.46, o.cy - o.r * 0.3);
      ctx.stroke();
    }
  }
  return canvas;
}

const fileName = (v: ExplainView) =>
  `${
    (v.product?.name ?? v.heading)
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'offer'
  }-offer.png`;

async function cardBlob(v: ExplainView): Promise<Blob | null> {
  try {
    const canvas = await drawExplainImage(v);
    if (!canvas) return null;
    return await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  } catch {
    return null;
  }
}

async function downloadImage(v: ExplainView): Promise<boolean> {
  const blob = await cardBlob(v);
  if (!blob) return false;
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(v);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  } catch {
    return false;
  }
}

/**
 * Share: the card's picture and the text through the device's share sheet (WhatsApp and the
 * rest) where files can be shared; the text alone where only text can; otherwise the text is
 * copied. 'cancelled' when the person closed the sheet.
 */
export async function shareOffer(
  v: ExplainView,
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const text = explainShareText(v);
  const title = v.product?.name ?? v.heading;
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const attempt = async (data: ShareData): Promise<'shared' | 'cancelled' | 'failed'> => {
    try {
      await nav!.share(data);
      return 'shared';
    } catch (e) {
      return e instanceof DOMException && e.name === 'AbortError' ? 'cancelled' : 'failed';
    }
  };
  if (nav?.share) {
    if (nav.canShare) {
      const blob = await cardBlob(v);
      if (blob) {
        const file = new File([blob], fileName(v), { type: 'image/png' });
        if (nav.canShare({ files: [file] })) {
          const r = await attempt({ files: [file], text, title });
          if (r !== 'failed') return r;
        }
      }
    }
    const r = await attempt({ text, title });
    if (r !== 'failed') return r;
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}
