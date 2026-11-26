import type { Product } from './catalogue.js';
import { aboutItem, modelText, productTitle, specValue } from './product-page.js';

/**
 * Share a product (Ruling 426; Ruling 450, owner 26-11-2026: "share shares the link — what I want
 * is to share product details except price!"). A Business Partner shares with their own customer,
 * so the share is the product's DETAILS (and its catalogue photo, attached by the app), never a
 * link: the name, brand, model and part number, up to 6 key specs and the warranty, as plain
 * WhatsApp text. Never a price, MRP, offer or scheme amount, stock or anything about the Business
 * Partner's account: the builder reads only the fields below, and any line that still carries a
 * money, offer or stock word is dropped (belt and braces against a catalogue field that holds one).
 */

/** Kept for the offer share's link (offer-slabs.ts); a product share carries no link. */
export const SHARE_ORIGIN = 'https://my.gronext.in';

/** The last line of every product share (no URL: the owner wants the details only). */
export const SHARE_FOOTER = 'Shared from myGroNext';

/** The most spec bullets a share carries. */
export const SHARE_MAX_SPECS = 6;

/** The fields a share may read: nothing priced, no offer, no badge, no stock. */
export type ShareableProduct = Pick<Product, 'id' | 'name' | 'brand' | 'model'> & {
  partNo?: string | null;
  warranty?: string | null;
  specLine?: string | null;
  specs?: readonly { label: string; value: string }[];
  photo?: { id: string } | null;
  photos?: readonly { id: string }[];
};

/** A money, offer, scheme or stock word: a line carrying one is never shared. */
const UNSHAREABLE =
  /₹|\bRs\.?\s?\d|\bINR\b|\bMRP\b|\bNLC\b|price|offer|cashback|discount|scheme|stock|availab|credit|https?:|www\./i;

const shareable = (s: string | null): s is string => s !== null && s !== '' && !UNSHAREABLE.test(s);

/** WhatsApp's bold marks: an asterisk or underscore inside the title would break them. */
const plain = (s: string) =>
  s
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The title as the product page shows it; never one with money in it. */
function shareTitle(p: ShareableProduct): string {
  const t = plain(productTitle(p));
  if (shareable(t)) return t;
  return plain([specValue(p.brand), modelText(p.model)].filter(Boolean).join(' ')) || 'Product';
}

/** Up to 6 key specs: the catalogue's chips, else the name's own bracketed list, else the line. */
function shareSpecs(p: ShareableProduct): string[] {
  const chips = (p.specs ?? [])
    .map((c) => {
      const label = specValue(c.label);
      const value = specValue(c.value);
      return label && value ? `${label}: ${value}` : null;
    })
    .filter(shareable);
  const about = aboutItem(p.name).filter(shareable);
  const line = specValue(p.specLine ?? null);
  const picked =
    chips.length > 0 ? chips : about.length > 0 ? about : shareable(line) ? [line] : [];
  return picked.slice(0, SHARE_MAX_SPECS).map((s) => `• ${s}`);
}

/**
 * The share text, one fact per line, a line left out when its value is empty, a placeholder or
 * unshareable:
 *   *HP Laptop 15-FD1652TU*
 *   Brand: HP
 *   Model: 15-FD1652TU
 *   Part number: A1B2C3PA
 *   • Processor: Core 3
 *   • RAM: 8 GB
 *   Warranty: 1 Year
 *
 *   Shared from myGroNext
 */
export function productShareText(p: ShareableProduct): string {
  const brand = specValue(p.brand);
  const model = modelText(p.model);
  const part = specValue(p.partNo ?? null);
  const warranty = specValue(p.warranty ?? null);
  const lines = [
    `*${shareTitle(p)}*`,
    brand && `Brand: ${brand}`,
    model && `Model: ${model}`,
    part && `Part number: ${part}`,
    ...shareSpecs(p),
    warranty && `Warranty: ${warranty}`,
  ].filter((l): l is string => typeof l === 'string' && shareable(l));
  return [...lines, '', SHARE_FOOTER].join('\n');
}

/** The photo the share attaches: the gallery's first, else the card photo; null when none. */
export function productSharePhotoId(p: ShareableProduct): string | null {
  return p.photos?.[0]?.id ?? p.photo?.id ?? null;
}

/** A plain file name for the attached photo ("HP-Laptop-15-FD1652TU.jpg"). */
export function productShareFileName(p: ShareableProduct): string {
  const base = shareTitle(p)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  return `${base || 'product'}.jpg`;
}

/** What the share sheet gets: a title, the text, the photo to attach and its file name. */
export function productShare(p: ShareableProduct): {
  title: string;
  text: string;
  photoId: string | null;
  fileName: string;
} {
  return {
    title: shareTitle(p),
    text: productShareText(p),
    photoId: productSharePhotoId(p),
    fileName: productShareFileName(p),
  };
}
