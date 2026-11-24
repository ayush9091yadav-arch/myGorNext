import { useEffect, useState } from 'react';
import { productShare, type ShareableProduct } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { copyText } from './OfferExplainer';

/**
 * Share a product (Ruling 426): the phone's or computer's share sheet where there is one
 * (WhatsApp and the rest), else the text is copied and "Link copied" shows. The text is the
 * product only (name, brand, specs, warranty, link): never a price, an offer or stock.
 */
export function ShareButton({ product }: { product: ShareableProduct }) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return;
    const t = setTimeout(() => setSaid(null), 2500);
    return () => clearTimeout(t);
  }, [said]);
  const share = async () => {
    const s = productShare(product);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: s.title, text: s.text });
        return;
      } catch (e) {
        // The person closed the sheet: nothing to say. Anything else: copy instead.
        if (e instanceof DOMException && e.name === 'AbortError') return;
      }
    }
    setSaid((await copyText(s.text)) ? 'Link copied' : 'Could not copy the link');
  };
  return (
    <span className="pp-share">
      <button
        type="button"
        className="pp-share-btn"
        aria-label={`Share ${product.name}`}
        title="Share"
        onClick={() => void share()}
      >
        <Icon name="share" size={20} />
      </button>
      <span className="pp-share-said" role="status">
        {said}
      </span>
    </span>
  );
}
