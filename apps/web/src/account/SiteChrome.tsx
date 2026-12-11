import { useEffect, useRef, useState } from 'react';
import { allBrands, brandHash, ProductsResponse, YOU_LABEL } from '@mygronext/shared';
import logoDark from '../assets/brand/mygronext-lockup-dark.svg';
import { productsPath, useCatalogueHome, useCatalogueQuery } from '../catalogue/useCatalogue';
import { useCallHref } from '../contact';

/** A computer's width (768 px up): the strip's links and the footer exist only there. */
export function useWide(): boolean {
  const q = '(min-width: 768px)';
  const get = () => typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const on = () => setWide(get());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return wide;
}

/** How many brand links the computer's second strip carries (the busiest first). */
const STRIP_BRANDS = 6;

/** The catalogue's brands by product count, from the one cached list read Home also makes. */
function useTopBrands(max: number) {
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  return all.state === 'ok' && all.data
    ? allBrands(all.data.facets.brands)
        .sort((a, b) => b.count - a.count)
        .slice(0, max)
    : [];
}

/**
 * Amazon-v2 (owner 27-11, amazon.in): on a computer the dark strip under the band carries, after
 * the sections, the catalogue's own categories and busiest brands (real names and links only);
 * a link with no room drops out whole.
 * Hidden on a phone, where the bottom tab bar is the navigation.
 */
export function StripLinks() {
  return useWide() ? <StripLinksIn /> : null;
}
function StripLinksIn() {
  const home = useCatalogueHome();
  const brands = useTopBrands(STRIP_BRANDS);
  const cats = home.state === 'ok' && home.data ? home.data.categories : [];
  return (
    <ul className="strip-extra" aria-label="Shop by category and brand">
      {cats.map((c) => (
        <li key={c.code}>
          <a href={`#shop/${c.code}`}>{c.name}</a>
        </li>
      ))}
      <li>
        <a href="#products?new=1">New launches</a>
      </li>
      <li>
        <a href="#bought">Buy again</a>
      </li>
      <li>
        <a href="#offers">Customer offers</a>
      </li>
      <li>
        <a href="#wishlist">Wish List</a>
      </li>
      {brands.map((b) => (
        <li key={b.slug}>
          <a href={brandHash(b.slug)}>{b.name}</a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Amazon-v2 (owner 27-11): the amazon.in footer on a computer — "Back to top", then link columns
 * of real places in myGroNext (sections, categories, brands, help), on the dark band. A phone has
 * no footer (the tab bar), as in the Amazon app.
 */
export function SiteFooter() {
  return useWide() ? <SiteFooterIn /> : null;
}
function SiteFooterIn() {
  const callHref = useCallHref();
  const home = useCatalogueHome();
  const brands = useTopBrands(10);
  const cats = home.state === 'ok' && home.data ? home.data.categories : [];
  // only shown once the page is taller than the window (a short page needs no "Back to top")
  const ref = useRef<HTMLElement>(null);
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const on = () => setTall(document.documentElement.scrollHeight > window.innerHeight * 1.4);
    on();
    const t = window.setInterval(on, 1500);
    return () => window.clearInterval(t);
  }, []);
  return (
    <footer className="site-foot" ref={ref}>
      {tall && (
        <button type="button" className="foot-top" onClick={() => window.scrollTo({ top: 0 })}>
          Back to top
        </button>
      )}
      <div className="foot-cols">
        <nav aria-label="Your account">
          <h2>{YOU_LABEL}</h2>
          <ul>
            <li>
              <a href="#orders">Your orders</a>
            </li>
            <li>
              <a href="#outstanding">Total Receivable</a>
            </li>
            <li>
              <a href="#documents">Documents</a>
            </li>
            <li>
              <a href="#wishlist">Your Wish List</a>
            </li>
            <li>
              <a href="#account">Your account</a>
            </li>
          </ul>
        </nav>
        <nav aria-label="Shop">
          <h2>Shop</h2>
          <ul>
            {cats.map((c) => (
              <li key={c.code}>
                <a href={`#shop/${c.code}`}>{c.name}</a>
              </li>
            ))}
            <li>
              <a href="#products?new=1">New launches</a>
            </li>
            <li>
              <a href="#offers">Customer offers</a>
            </li>
          </ul>
        </nav>
        {brands.length > 0 && (
          <nav aria-label="Brands">
            <h2>Brands</h2>
            <ul className="foot-brands">
              {brands.map((b) => (
                <li key={b.slug}>
                  <a href={brandHash(b.slug)}>{b.name}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <nav aria-label="Help">
          <h2>Let us help you</h2>
          <ul>
            {callHref && (
              <li>
                <a href={callHref}>Call GroNext</a>
              </li>
            )}
            <li>
              <a href="#report">Report a problem</a>
            </li>
            <li>
              <a href="#notifications">Notifications</a>
            </li>
            <li>
              <a href="#devices">Devices</a>
            </li>
          </ul>
        </nav>
      </div>
      <div className="foot-base">
        <img src={logoDark} alt="myGroNext" width={120} height={21} />
      </div>
    </footer>
  );
}
