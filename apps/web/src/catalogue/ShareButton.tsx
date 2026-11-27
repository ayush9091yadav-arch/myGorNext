import { useEffect, useState } from 'react';
import { offerShare, productShare, type CardProduct, type Offer } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { copyText } from './OfferExplainer';
import { ShareCardSheet } from './ShareCardSheet';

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

const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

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
        product: CardProduct;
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
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (said === null) return;
    const t = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(t);
  }, [said]);
  const share = async () => {
    if (props.product) {
      setSheet(true);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      setSaid(await shareOffer(props.offer));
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
        {sheet && props.product && (
          <ShareCardSheet product={props.product} onClose={() => setSheet(false)} />
        )}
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
      {sheet && props.product && (
        <ShareCardSheet product={props.product} onClose={() => setSheet(false)} />
      )}
    </span>
  );
}
