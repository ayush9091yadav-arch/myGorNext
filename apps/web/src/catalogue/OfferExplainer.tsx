import { useEffect, useMemo, useRef, useState } from 'react';
import {
  EXPLAIN_STRINGS,
  customerOffers,
  explainImageBlocks,
  explainOffers,
  explainShareText,
  type ExplainBlockRole,
  type ExplainOffer,
  type ExplainView,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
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
  const [msg, setMsg] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const v = useMemo(
    () =>
      explainOffers({
        offers,
        product: product ? { name: product.name, photo: product.photo } : null,
        sellingPrice: price,
        showPrice,
        firmName: me.firm.name,
        showFirm,
      }),
    [offers, product, price, showPrice, showFirm, me.firm.name],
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
          <button type="button" className="btn act" onClick={() => void copy()}>
            {S.copyText}
          </button>
          <button type="button" className="btn act xp-img" onClick={() => void download()}>
            <Icon name="download" size={16} />
            {S.downloadImage}
          </button>
        </div>
      </div>
    </div>
  );
}

/** What the customer sees (and what the image and the text carry). */
export function CustomerCard({ v }: { v: ExplainView }) {
  return (
    <article className="xp-card" aria-label="Customer view">
      <p className="xp-brand">{v.brand}</p>
      {v.product && (
        <div className="xp-top">
          {v.product.photoId && (
            <img className="xp-photo" src={photoSrc(v.product.photoId, 'thumb')} alt="" />
          )}
          <h3 className="xp-name">{v.product.name}</h3>
        </div>
      )}
      <p className="xp-heading">{v.heading}</p>
      <ul className="xp-list">
        {v.benefits.map((b) => (
          <li key={b.key} className={b.applies ? 'xp-b on' : 'xp-b'}>
            <span className="xp-tickmark" aria-hidden="true">
              <Icon name="check" size={14} />
            </span>
            <span>
              {b.text}
              {b.applies && <mark className="xp-applies">{b.applies}</mark>}
            </span>
          </li>
        ))}
      </ul>
      {v.price && <p className="xp-ourprice">{v.price}</p>}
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

// ---- the image card (canvas; no library) ----

const W = 1080;
const PAD = 64;
const FONT = 'Inter, "Segoe UI", Roboto, Arial, sans-serif';
const STYLE: Record<
  ExplainBlockRole,
  { size: number; weight: number; color: string; gap: number }
> = {
  brand: { size: 40, weight: 800, color: '--color-text', gap: 20 },
  title: { size: 44, weight: 700, color: '--color-text', gap: 16 },
  heading: { size: 30, weight: 600, color: '--color-text-muted', gap: 28 },
  benefit: { size: 34, weight: 500, color: '--color-text', gap: 10 },
  applies: { size: 32, weight: 700, color: '--color-text', gap: 22 },
  price: { size: 34, weight: 700, color: '--color-text', gap: 18 },
  valid: { size: 30, weight: 600, color: '--color-text-2', gap: 12 },
  terms: { size: 26, weight: 400, color: '--color-text-muted', gap: 22 },
  shop: { size: 34, weight: 700, color: '--color-text', gap: 0 },
};
const PHOTO = 360;

/** A colour token from styles/tokens.css (the canvas cannot read var()); black if missing. */
const tok = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'black';

/** Lines that fit `max` pixels, by the canvas's own measure. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    const next = cur === '' ? w : `${cur} ${w}`;
    if (cur !== '' && ctx.measureText(next).width > max) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur !== '') out.push(cur);
  return out;
}

const loadPhoto = (id: string | null): Promise<HTMLImageElement | null> =>
  new Promise((done) => {
    if (!id || typeof Image === 'undefined') return done(null);
    const img = new Image();
    const t = setTimeout(() => done(null), 4000);
    img.onload = () => {
      clearTimeout(t);
      done(img);
    };
    img.onerror = () => {
      clearTimeout(t);
      done(null);
    };
    img.src = photoSrc(id, 'full');
  });

/** Draw the customer card on a canvas; null when the browser cannot. */
export async function drawExplainImage(v: ExplainView): Promise<HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const photo = await loadPhoto(v.product?.photoId ?? null);
  const blocks = explainImageBlocks(v);
  const inner = W - PAD * 2;
  const laid = blocks.map((b) => {
    const st = STYLE[b.role];
    ctx.font = `${st.weight} ${st.size}px ${FONT}`;
    const indent = b.role === 'benefit' || b.role === 'applies' ? 48 : 0;
    return {
      ...b,
      st,
      indent,
      lines: wrap(ctx, b.text, inner - indent - (b.role === 'applies' ? 24 : 0)),
    };
  });
  const lh = (size: number) => Math.round(size * 1.35);
  let h = PAD + 12; // the yellow band
  for (const b of laid) {
    h += b.lines.length * lh(b.st.size) + b.st.gap + (b.role === 'applies' ? 16 : 0);
    if (b.role === 'brand' && photo) h += PHOTO + 24;
  }
  h += PAD;
  canvas.width = W;
  canvas.height = h;
  ctx.fillStyle = tok('--card-bg');
  ctx.fillRect(0, 0, W, h);
  ctx.fillStyle = tok('--btn-primary');
  ctx.fillRect(0, 0, W, 12);
  ctx.textBaseline = 'top';
  let y = PAD + 12;
  for (const b of laid) {
    ctx.font = `${b.st.weight} ${b.st.size}px ${FONT}`;
    const x = PAD + b.indent;
    if (b.role === 'benefit') {
      ctx.fillStyle = tok('--btn-buy');
      ctx.beginPath();
      ctx.arc(PAD + 14, y + b.st.size / 2 + 2, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    if (b.role === 'applies') {
      ctx.fillStyle = tok('--gold-400');
      ctx.fillRect(x, y, inner - b.indent, b.lines.length * lh(b.st.size) + 16);
      y += 8;
    }
    ctx.fillStyle = tok(b.st.color);
    for (const l of b.lines) {
      ctx.fillText(l, b.role === 'applies' ? x + 12 : x, y);
      y += lh(b.st.size);
    }
    y += b.st.gap + (b.role === 'applies' ? 8 : 0);
    if (b.role === 'brand' && photo) {
      ctx.fillStyle = tok('--photo-bg');
      ctx.fillRect(PAD, y, inner, PHOTO);
      const r = Math.min((inner - 40) / photo.naturalWidth, (PHOTO - 40) / photo.naturalHeight, 4);
      const pw = photo.naturalWidth * r;
      const ph = photo.naturalHeight * r;
      try {
        ctx.drawImage(photo, PAD + (inner - pw) / 2, y + (PHOTO - ph) / 2, pw, ph);
      } catch {
        // a photo the browser will not draw: the card goes without it
      }
      y += PHOTO + 24;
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

async function downloadImage(v: ExplainView): Promise<boolean> {
  try {
    const canvas = await drawExplainImage(v);
    if (!canvas) return false;
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!blob) return false;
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
