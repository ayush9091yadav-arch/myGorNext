import { LOGO_FACTS, brandLogo, brandLogoPath, logoFit } from '@mygronext/shared';
import { API_BASE } from '../api/client';
import './brand-logo.css';

/** An API path (bundled brand art) or GroNext's override on the CDN (https), as an img src. */
export const artSrc = (u: string): string => (/^https:\/\//.test(u) ? u : `${API_BASE}${u}`);

/**
 * Ruling 423: a brand's official logo (re-hosted SVG, never redrawn), sized so logos of every
 * shape look equal side by side (`logoFit`: about the same area inside `box`, a dense mark a
 * little smaller). A brand without a logo renders nothing: the caller keeps its name as text.
 * `src` is GroNext's override logo for the store header.
 */
export function BrandLogo({
  slug,
  box,
  src,
  fill,
  className,
  decorative,
}: {
  slug: string;
  box: { w: number; h: number };
  src?: string | null;
  /** The share of the box a plain wordmark covers (logoFit's `fill`). */
  fill?: number;
  className?: string;
  /** The name is said next to it (a tile's label): the picture is not read out. */
  decorative?: boolean;
}) {
  const logo = brandLogo(slug);
  if (logo === null) return null;
  const size = logoFit(logo.aspect, box, logo.weight, fill);
  return (
    <img
      className={className ?? 'blogo'}
      src={src ? artSrc(src) : artSrc(brandLogoPath(logo.key, 'svg'))}
      alt={decorative ? '' : `${logo.name} logo`}
      width={size.w}
      height={size.h}
      style={{ width: size.w, height: size.h }}
      decoding="async"
      draggable={false}
    />
  );
}

/** A sub-brand line's logo ("hp-victus"), white on its dark strip; null when none ships. */
export function LineLogo({ line, height, alt }: { line: string; height: number; alt: string }) {
  const f = LOGO_FACTS[line];
  if (!f) return null;
  const w = Math.round(height * f.aspect);
  return (
    <img
      className="bsc-line-logo"
      src={artSrc(brandLogoPath(line, 'svg'))}
      alt={alt}
      width={w}
      height={height}
      style={{ width: w, height }}
      decoding="async"
      draggable={false}
    />
  );
}
