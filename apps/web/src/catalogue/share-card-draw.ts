import {
  CARD_INK,
  SHARE_CARD,
  PHONE_ICON_PATH,
  brandLogoPath,
  cardContent,
  cardLogo,
  cardOfferLines,
  layoutCard,
  trimBounds,
  type CardFirm,
  type CardFont,
  type CardProduct,
} from '@mygronext/shared';
import { artSrc } from './BrandLogo';
import { photoSrc } from './useCatalogue';

/*
 * The customer share card on a canvas (owner 27-11-2026): the layout is @mygronext/shared's
 * layoutCard, the same one the phone draws as an SVG. The photo comes through the session
 * (same origin, so the canvas stays clean) and its white margins are trimmed here.
 */

const FONT = 'Inter, "Segoe UI", Roboto, Arial, sans-serif';

const fontOf = (f: CardFont): string => `${f.weight} ${f.size}px ${FONT}`;

function setFont(ctx: CanvasRenderingContext2D, f: CardFont): void {
  ctx.font = fontOf(f);
  if ('letterSpacing' in ctx)
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
      `${(f.ls * f.size).toFixed(2)}px`;
}

const loadImage = (src: string, ms = 8000): Promise<HTMLImageElement | null> =>
  new Promise((done) => {
    if (typeof Image === 'undefined') return done(null);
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

interface Photo {
  img: HTMLImageElement;
  src: { x: number; y: number; w: number; h: number };
}

/** The catalogue photo with its white margins trimmed; null when there is none or it did not load. */
async function loadPhoto(id: string | null): Promise<Photo | null> {
  if (id === null) return null;
  try {
    const r = await fetch(photoSrc(id, 'full'), { credentials: 'include' });
    if (!r.ok) return null;
    const url = URL.createObjectURL(await r.blob());
    const img = await loadImage(url);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    if (!img) return null;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    let box = { x: 0, y: 0, w, h };
    try {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const cx = c.getContext('2d', { willReadFrequently: true });
      if (cx) {
        cx.drawImage(img, 0, 0);
        box = trimBounds(cx.getImageData(0, 0, w, h).data, w, h) ?? box;
      }
    } catch {
      // the picture could not be read back: it is used as it is
    }
    return { img, src: box };
  } catch {
    return null;
  }
}

async function fontsReady(): Promise<void> {
  try {
    await Promise.all([400, 500, 600, 700, 800].map((w) => document.fonts.load(`${w} 40px Inter`)));
    await document.fonts.ready;
  } catch {
    // the system font is used
  }
}

export interface CardAssets {
  photo: Photo | null;
  logo: HTMLImageElement | null;
  /** the bank and UPI logos of the product's offers, by data URI */
  arts: Map<string, HTMLImageElement>;
}

/** Fetch the photo and the brand logo once; the card is redrawn from them as the phone is typed. */
export async function loadCardAssets(p: CardProduct, photoId: string | null): Promise<CardAssets> {
  const kit = cardLogo(p);
  const [photo, logo] = await Promise.all([
    loadPhoto(photoId),
    kit ? loadImage(artSrc(brandLogoPath(kit.key, 'png'))) : Promise.resolve(null),
    fontsReady(),
  ]);
  const arts = new Map<string, HTMLImageElement>();
  const uris = new Set(
    cardOfferLines(p.offers ?? []).flatMap((o) =>
      o.chips.flatMap((c) => (c.kind === 'art' ? [c.uri] : [])),
    ),
  );
  await Promise.all(
    [...uris].map(async (u) => {
      const img = await loadImage(u);
      if (img) arts.set(u, img);
    }),
  );
  return { photo, logo, arts };
}

/** Draw the card on a new canvas (1080 x 1350). */
export function drawShareCard(
  p: CardProduct,
  firm: CardFirm,
  phone: string,
  a: CardAssets,
  withOffers = false,
): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const layout = layoutCard(
    {
      ...cardContent(p, firm, phone, withOffers),
      photo: a.photo ? { w: a.photo.src.w, h: a.photo.src.h } : null,
      logo: a.logo ? { w: a.logo.naturalWidth, h: a.logo.naturalHeight } : null,
    },
    (text, font) => {
      setFont(ctx, font);
      return ctx.measureText(text).width;
    },
  );
  canvas.width = SHARE_CARD.w;
  canvas.height = layout.height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHARE_CARD.w, layout.height);
  ctx.textBaseline = 'alphabetic';
  ctx.imageSmoothingQuality = 'high';
  if (a.photo && layout.photoBox) {
    const b = layout.photoBox;
    const s = a.photo.src;
    try {
      ctx.drawImage(a.photo.img, s.x, s.y, s.w, s.h, b.x, b.y, b.w, b.h);
    } catch {
      // a picture the browser will not draw: the card goes without it
    }
  }
  for (const it of layout.items) {
    if (it.type === 'text') {
      setFont(ctx, it.font);
      ctx.fillStyle = it.color;
      ctx.textAlign = it.align === 'right' ? 'right' : 'left';
      ctx.fillText(it.text, it.x, it.y);
    } else if (it.type === 'rule') {
      ctx.fillStyle = it.color;
      ctx.fillRect(it.x, it.y, it.w, it.t);
    } else if (it.type === 'vrule') {
      ctx.fillStyle = it.color;
      ctx.fillRect(it.x, it.y, it.t, it.h);
    } else if (it.type === 'logo' && a.logo) {
      ctx.drawImage(a.logo, it.x, it.y, it.w, it.h);
    } else if (it.type === 'chip') {
      ctx.beginPath();
      ctx.roundRect(it.x + 0.75, it.y + 0.75, it.w - 1.5, it.h - 1.5, 10);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#dddddd';
      ctx.stroke();
    } else if (it.type === 'art') {
      const img = a.arts.get(it.uri);
      if (img) ctx.drawImage(img, it.x, it.y, it.w, it.h);
    } else if (it.type === 'phoneIcon') {
      const k = it.size / 24;
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.scale(k, k);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = CARD_INK;
      ctx.stroke(new Path2D(PHONE_ICON_PATH));
      ctx.restore();
    }
  }
  return canvas;
}

export const canvasBlob = (c: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((done) => c.toBlob(done, 'image/png'));
