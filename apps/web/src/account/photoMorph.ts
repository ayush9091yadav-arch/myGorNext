import { flushSync } from 'react-dom';

/**
 * Ruling 553: opening a product from a tile, its photo grows into the product page's photo (the
 * View Transitions API, where the browser has it; elsewhere the page simply changes, as before).
 * Only a product opened from a photo tile moves: every other page change stays instant (pages
 * are changed many times a day, Emil Kowalski's frequency rule). Nothing waits: the new page is
 * rendered at once inside the transition; reduced motion starts no transition at all.
 */
type Doc = Document & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> };
};

let armed: HTMLElement | null = null;

const reduced = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A click (capture phase) on a link to a product: name the tile's photo for the morph. */
export function armPhotoMorph(e: Event): void {
  const d = document as Doc;
  if (typeof d.startViewTransition !== 'function' || reduced()) return;
  const t = e.target;
  if (!(t instanceof Element)) return;
  const link = t.closest('a[href^="#product/"]');
  // a product page already shows the named photo: two of one name would cancel the transition
  if (link === null || document.querySelector('.gal') !== null) return;
  const photo = link.querySelector<HTMLElement>('.ph-box');
  if (photo === null) return;
  photo.style.setProperty('view-transition-name', 'mg-photo');
  armed = photo;
}

/** Runs a route change; inside a view transition when a product photo was armed by the click. */
export function routeChange(change: () => void): void {
  const d = document as Doc;
  const photo = armed;
  armed = null;
  if (photo === null || typeof d.startViewTransition !== 'function' || reduced()) {
    change();
    return;
  }
  try {
    const vt = d.startViewTransition(() => {
      // the old page's snapshot is taken: the tile gives up the name to the product page's photo
      photo.style.removeProperty('view-transition-name');
      flushSync(change);
    });
    vt.finished.catch(() => undefined);
  } catch {
    photo.style.removeProperty('view-transition-name');
    change();
  }
}
