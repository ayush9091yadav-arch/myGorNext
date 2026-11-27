import { useEffect, useRef, useState } from 'react';
import { offerShare, productShare, type Offer, type ShareableProduct } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { copyText } from './OfferExplainer';
import { photoSrc } from './useCatalogue';

/**
 * The platform's own share glyph: iOS's box-and-arrow on Apple devices, Android's three joined
 * dots everywhere else (Android, Windows, Linux), as Amazon and Flipkart draw it on each.
 */
export function shareGlyph(ua: string): 'share' | 'share-android' {
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(ua) ? 'share' : 'share-android';
}

const userAgent = (): string => {
  try {
    return navigator.userAgent;
  } catch {
    return '';
  }
};

/** The product's catalogue photo as a file to attach; null when it cannot be fetched. */
async function photoFile(id: string | null, name: string): Promise<File | null> {
  if (id === null) return null;
  try {
    const r = await fetch(photoSrc(id, 'full'), { credentials: 'include' });
    if (!r.ok) return null;
    const blob = await r.blob();
    return new File([blob], name, { type: blob.type || 'image/jpeg' });
  } catch {
    return null;
  }
}

/** Save the photo through a plain download link (the fallback where files cannot be shared). */
function download(file: File): boolean {
  try {
    const href = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = href;
    a.download = file.name;
    a.rel = 'noopener';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    return true;
  } catch {
    return false;
  }
}

const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/**
 * Ruling 450 (owner 26-11-2026): a product's share is its DETAILS and its catalogue photo, never
 * a link and never a price, offer or stock (`productShare` in shared). Where the browser can share
 * files (`navigator.canShare({ files })`: phones, Chrome and Edge on a computer) one share sheet
 * gets the photo and the text; elsewhere the text is copied and the photo downloaded, and a
 * toast says so. The photo is fetched as the page opens (the gallery already has it cached), so
 * the click shares at once: Safari only opens the sheet straight from the tap.
 */
async function shareProduct(
  p: ShareableProduct,
  ready: Promise<File | null> | null,
): Promise<string | null> {
  const s = productShare(p);
  const file = await (ready ?? photoFile(s.photoId, s.fileName));
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (typeof nav.share === 'function') {
    const withFile: ShareData | null = file
      ? { title: s.title, text: s.text, files: [file] }
      : null;
    const data =
      withFile && typeof nav.canShare === 'function' && nav.canShare(withFile)
        ? withFile
        : file === null
          ? { title: s.title, text: s.text }
          : null;
    if (data !== null) {
      try {
        await nav.share(data);
        return null;
      } catch (e) {
        if (aborted(e)) return null;
        // anything else: copy and download below
      }
    }
  }
  const copied = await copyText(s.text);
  const saved = file !== null && download(file);
  if (copied && saved) return 'Details copied, photo saved';
  if (copied) return 'Details copied';
  return saved ? 'Photo saved' : 'Could not share. Try again.';
}

/** Review P1 point 42: a customer offer (its words, dates and link), unchanged. */
async function shareOffer(
  o: Pick<Offer, 'id' | 'title' | 'headline' | 'brand' | 'validFrom' | 'validTo'>,
): Promise<string | null> {
  const s = offerShare(o);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: s.title, text: s.text });
      return null;
    } catch (e) {
      if (aborted(e)) return null;
    }
  }
  return (await copyText(s.text)) ? 'Link copied' : 'Could not copy the link';
}

export function ShareButton(
  props:
    | {
        product: ShareableProduct;
        offer?: undefined;
        /** Owner 27-11 (Amazon cart): a small "Share" text link instead of the glyph. */
        link?: boolean;
      }
    | {
        offer: Pick<Offer, 'id' | 'title' | 'headline' | 'brand' | 'validFrom' | 'validTo'>;
        product?: undefined;
        link?: undefined;
      },
) {
  const name = props.product ? productShare(props.product).title : props.offer.title;
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = useRef<Promise<File | null> | null>(null);
  const photoId = props.product ? productShare(props.product).photoId : null;
  const fileName = props.product ? productShare(props.product).fileName : '';
  useEffect(() => {
    ready.current = photoId === null ? null : photoFile(photoId, fileName);
  }, [photoId, fileName]);
  useEffect(() => {
    if (said === null) return;
    const t = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(t);
  }, [said]);
  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setSaid(
        await (props.product
          ? shareProduct(props.product, ready.current)
          : shareOffer(props.offer)),
      );
    } finally {
      setBusy(false);
    }
  };
  const glyph = shareGlyph(userAgent());
  if (props.link)
    return (
      <span className="cl-share">
        <button
          type="button"
          className="link ct-act"
          aria-label={`Share ${name}`}
          aria-busy={busy || undefined}
          onClick={() => void share()}
        >
          Share
        </button>
        <span className="pp-share-said" role="status">
          {said}
        </span>
      </span>
    );
  return (
    <span className={props.product ? 'pp-share pp-share-photo' : 'pp-share'}>
      <button
        type="button"
        className="pp-share-btn"
        aria-label={`Share ${name}`}
        aria-busy={busy || undefined}
        title="Share"
        onClick={() => void share()}
      >
        <Icon name={glyph} size={22} />
      </button>
      <span className="pp-share-said" role="status">
        {said}
      </span>
    </span>
  );
}
