import type { Product } from './catalogue.js';
import { modelText, specValue } from './product-page.js';

/**
 * Share a product (owner 24-11-2026: "add option to share product!"; Ruling 426). A dealer shares
 * with their own customer, so the text is the product only: its name, brand and model, the key
 * specs line, the warranty and a link. Never a price (NLC), an offer, a stock word, a badge or
 * anything about the dealer's account: the function reads only the fields below.
 */
export const SHARE_ORIGIN = 'https://my.gronext.in';

/** The fields a share may read: nothing priced, no offer, no badge. */
export type ShareableProduct = Pick<Product, 'id' | 'name' | 'brand' | 'model'> & {
  specLine?: string | null;
  warranty?: string | null;
};

/** The product's link: the web app's own product route (a dealer signs in and lands on it). */
export const productShareUrl = (id: string): string => `${SHARE_ORIGIN}/#product/${id}`;

/**
 * The share text, one fact per line, a line left out when its value is empty or a placeholder:
 *   Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd)
 *   HP · Model 15-FD1652TU        (the model only when the name does not already carry it)
 *   Core 3 · 8 GB · 512 GB · 15.6"
 *   Warranty: 1 Year
 *   https://my.gronext.in/#product/<id>
 */
export function productShareText(p: ShareableProduct): string {
  const name = p.name.trim();
  const brand = specValue(p.brand);
  const model = modelText(p.model);
  const showModel = model !== null && !name.toLowerCase().includes(model.toLowerCase());
  const brandLine = [brand, showModel ? `Model ${model}` : null].filter(Boolean).join(' · ');
  const spec = specValue(p.specLine ?? null);
  const warranty = specValue(p.warranty ?? null);
  return [
    name,
    brandLine || null,
    spec,
    warranty === null ? null : `Warranty: ${warranty}`,
    productShareUrl(p.id),
  ]
    .filter((l): l is string => l !== null && l !== '')
    .join('\n');
}

/** What the share sheet gets: a title (the name) and the text (which ends with the link). */
export function productShare(p: ShareableProduct): { title: string; text: string; url: string } {
  return { title: p.name.trim(), text: productShareText(p), url: productShareUrl(p.id) };
}
