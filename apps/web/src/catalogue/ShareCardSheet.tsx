import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  cardFileName,
  cardOfferLines,
  phoneUsable,
  productSharePhotoId,
  type CardFirm,
  type CardProduct,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { useMe } from '../session';
import { canvasBlob, drawShareCard, loadCardAssets, type CardAssets } from './share-card-draw';
import './filters.css';
import './explainer.css';
import './share-card.css';

/*
 * Owner 27-11-2026: Share on a product makes a picture for the dealer's own customers: the
 * product's photo and key figures, and the dealer's firm, phone and city at the foot. No price,
 * no GroNext name. The firm is the one selected ("Ordering for:"); the phone is typed here (the
 * API sends only the last four digits of the account's mobile) and kept in memory for this firm
 * while the page is open (the app stores nothing of a dealer's in the browser).
 */

/** The phone typed for each firm, kept while the page stays open (nothing is stored in the browser). */
const typed = new Map<string, string>();
const recall = (firmId: string): string => typed.get(firmId) ?? '';
const remember = (firmId: string, phone: string): void => {
  typed.set(firmId, phone);
};

const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function ShareCardSheet({
  product,
  onClose,
}: {
  product: CardProduct;
  onClose: () => void;
}) {
  const me = useMe();
  const city = me.firms.find((f) => f.id === me.firm.id)?.city ?? null;
  const firm: CardFirm = { name: me.firm.name, phone: '', city };
  const [phone, setPhone] = useState(() => recall(me.firm.id) || (me.mobile ?? ''));
  const [assets, setAssets] = useState<CardAssets | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  // owner 28-11: the card plain, or with the customer offers (a tick, off by default)
  const [withOffers, setWithOffers] = useState(false);
  const hasOffers = cardOfferLines(product.offers ?? []).length > 0;
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  const photoId = productSharePhotoId(product);
  const usable = phoneUsable(phone);
  // owner 28-11 ("share is not possible"): the phone is optional; only a half-typed number holds Share
  const blank = phone.trim() === '';
  const okPhone = blank || usable;

  useEffect(() => {
    let live = true;
    void loadCardAssets(product, photoId).then((a) => {
      if (live) setAssets(a);
    });
    return () => {
      live = false;
    };
    // the card's pictures are fetched once per product
  }, [product.id, photoId]);

  // redraw as the phone is typed (a short pause first); the picture is ready before the tap
  useEffect(() => {
    if (!assets) return;
    let live = true;
    const t = setTimeout(() => {
      const c = drawShareCard(product, firm, phone, assets, withOffers && hasOffers);
      if (!c) return;
      void canvasBlob(c).then((b) => {
        if (!live || !b) return;
        setBlob(b);
        if (shown.current) URL.revokeObjectURL(shown.current);
        shown.current = URL.createObjectURL(b);
        setSrc(shown.current);
      });
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [assets, phone, product, me.firm.name, city, withOffers, hasOffers]);

  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current);
    },
    [],
  );

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input')?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const name = cardFileName(product);
  const file = () => (blob ? new File([blob], name, { type: 'image/png' }) : null);
  const ready = blob !== null && okPhone;

  const share = async () => {
    const f = file();
    if (!f || !okPhone) return;
    remember(me.firm.id, phone);
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (
      typeof nav.share === 'function' &&
      typeof nav.canShare === 'function' &&
      nav.canShare({ files: [f] })
    ) {
      try {
        await nav.share({ files: [f], title: product.name });
        setMsg('');
        return;
      } catch (e) {
        if (aborted(e)) return;
      }
    }
    setMsg('This browser cannot share a picture. Use Download.');
  };
  const download = () => {
    const f = file();
    if (!f || !okPhone) return;
    remember(me.firm.id, phone);
    const href = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = href;
    a.download = f.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    setMsg('');
  };

  return createPortal(
    <div className="xp-back" onClick={onClose}>
      <div
        ref={box}
        className="fsheet xp sc"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sc-t"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fsheet-head">
          <h2 id="sc-t">Share with your customer</h2>
          <button type="button" className="fsheet-x" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className="fsheet-body sc-body">
          <div className="sc-preview">
            {src ? (
              <img src={src} alt={`Customer card for ${product.name}`} width={1080} height={1350} />
            ) : (
              <p className="sc-wait" role="status">
                Making the card…
              </p>
            )}
          </div>
          <div className="sc-fields">
            <p className="sc-label">Firm on the card</p>
            <p className="sc-firm">{me.firm.name}</p>
            <label className="sc-label" htmlFor="sc-phone">
              Phone number on the card
            </label>
            <input
              id="sc-phone"
              className="sc-input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={20}
              value={phone}
              placeholder="e.g. 98250 00000"
              onChange={(e) => setPhone(e.target.value)}
              aria-describedby="sc-hint"
            />
            {hasOffers && (
              <label className="sc-tick">
                <input
                  type="checkbox"
                  checked={withOffers}
                  onChange={(e) => setWithOffers(e.target.checked)}
                />
                Add customer offers
              </label>
            )}
            <p id="sc-hint" className="sc-hint">
              {usable
                ? 'Your customers call this number. No price is shown on the card.'
                : blank
                  ? 'Optional: add the number your customers should call. No price is shown on the card.'
                  : 'This number looks incomplete.'}
            </p>
          </div>
        </div>
        <div className="fsheet-foot sc-foot">
          <p className="sc-msg" role="status">
            {msg}
          </p>
          <div className="sc-actions">
            <button
              type="button"
              className="btn act sc-go sc-primary"
              disabled={!ready}
              onClick={() => void share()}
            >
              <Icon name="share" size={18} />
              Share
            </button>
            <button type="button" className="btn act sc-go" disabled={!ready} onClick={download}>
              <Icon name="download" size={18} />
              Download
            </button>
          </div>
        </div>
      </div>
    </div>,
    // inside .app, which holds the design tokens (--gut, --page-bg)
    document.querySelector('.app') ?? document.body,
  );
}
