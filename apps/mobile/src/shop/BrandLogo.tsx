import { Image, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import {
  BRAND_LOGOS,
  brandLogo,
  brandLogoPath,
  coverRect,
  logoFit,
  type ArtImage,
} from '@mygronext/shared';
import { apiUrl } from '../api/client';
import { PhotoAuth } from './ui';

/**
 * Ruling 423: the brands' official logos (and their art) on the phone, re-hosted by the API
 * behind login. Hook-free: the bearer comes through PhotoAuth's Consumer, so a view that draws a
 * logo can still be called as a function in tests.
 */

/** The API path or https address of a kit's or line's logo PNG, or null: no logo file. */
/** Ruling 429: the brand has a logo file the phone can draw (its chip shows only then). */
export function hasLogo(slug: string): boolean {
  const l = brandLogo(slug);
  return l !== null && logoSource(l.key) !== null;
}

export function logoSource(key: string): string | null {
  return BRAND_LOGOS.includes(key) ? brandLogoPath(key, 'png') : null;
}

/** An API path (behind login) or a CDN address (GroNext's override) as an image source. */
function sourceOf(uri: string, headers: Record<string, string> | null) {
  if (uri.startsWith('https://')) return { uri };
  return { uri: apiUrl(uri), headers: headers ?? undefined, cache: 'force-cache' as const };
}

/**
 * A brand picture or logo. The bearer comes from PhotoAuth through its Consumer (no hook), so
 * the store's view stays hook-free; signed out (no headers) it draws nothing.
 */
export function ArtPicture({
  uri,
  label,
  style,
  resizeMode = 'cover',
}: {
  uri: string;
  label?: string;
  style: StyleProp<ImageStyle>;
  resizeMode?: 'cover' | 'contain';
}) {
  return (
    <PhotoAuth.Consumer>
      {(headers) =>
        headers === null && !uri.startsWith('https://') ? (
          <View style={style as never} />
        ) : (
          <Image
            source={sourceOf(uri, headers)}
            style={style}
            resizeMode={resizeMode}
            accessible={label !== undefined}
            accessibilityLabel={label}
          />
        )
      }
    </PhotoAuth.Consumer>
  );
}

/**
 * A brand picture filling a box of `aspect` (width / height), cropped around its focus point
 * (fx, fy), as the web's object-position does: React Native's cover always centres, which cut
 * people's heads off. Sized in % of the box, so it needs no measuring (and no hook).
 */
export function FocalArt({
  img,
  aspect,
  style,
}: {
  img: ArtImage;
  aspect: number;
  style: StyleProp<ViewStyle>;
}) {
  const H = 100 / aspect;
  const c = coverRect(img, { w: 100, h: H });
  const pct = (v: number) => `${Math.round(v * 1000) / 1000}%` as const;
  return (
    <View style={[style, { overflow: 'hidden' }]}>
      <ArtPicture
        uri={img.narrow}
        label={img.alt}
        style={{
          position: 'absolute',
          width: pct(c.width),
          height: pct((c.height / H) * 100),
          left: pct(c.left),
          top: pct((c.top / H) * 100),
        }}
      />
    </View>
  );
}

/** A logo drawn optically equal to its neighbours (logoFit), in a `box`. */
export function LogoMark({
  uri,
  aspect,
  weight = 1,
  box,
  name,
  fill,
}: {
  uri: string;
  aspect: number;
  weight?: number;
  box: { w: number; h: number };
  name: string;
  fill?: number;
}) {
  const f = logoFit(aspect, box, weight, fill);
  return (
    <ArtPicture
      uri={uri}
      label={`${name} logo`}
      resizeMode="contain"
      style={{ width: f.w, height: f.h }}
    />
  );
}

/**
 * A brand's logo for tiles and offer cards (catalogue slug), or null when the brand has none
 * (its name stays text).
 */
export function BrandLogo({
  slug,
  box,
  fill,
}: {
  slug: string;
  box: { w: number; h: number };
  fill?: number;
}) {
  const l = brandLogo(slug);
  const src = l === null ? null : logoSource(l.key);
  if (l === null || src === null) return null;
  return (
    <LogoMark uri={src} aspect={l.aspect} weight={l.weight} box={box} name={l.name} fill={fill} />
  );
}

/** Whether a brand (slug) has a logo file to draw. */
export const hasLogoFile = (slug: string): boolean => {
  const l = brandLogo(slug);
  return l !== null && logoSource(l.key) !== null;
};
