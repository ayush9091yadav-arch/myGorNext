import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { shareIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { SheetModal, SheetOutside, SheetPanel, SheetScrim } from '../ui/Sheet';
import Svg, { G, Path, Image as SvgImage, Rect, Text as SvgText } from 'react-native-svg';
import {
  CARD_INK,
  PHONE_ICON_PATH,
  SHARE_CARD,
  brandLogoPath,
  cardContent,
  cardFileName,
  cardLogo,
  cardOfferLines,
  layoutCard,
  phoneUsable,
  productSharePhotoId,
  type CardFirm,
  type CardFont,
  type CardLayout,
  type CardProduct,
} from '@mygronext/shared';
import { requestBytes } from '../api/client';
import { Icon } from '../account/icons';
import { fontFamily, r, t } from '../theme';
import { base64ToBytes, bytesToBase64 } from './base64';
import { SHEET_MAX, sheetAsideMax } from '../ui/layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStatusCorner } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

/*
 * Owner 27-11-2026: Share on a product makes the customer card (the same layout as the web's,
 * @mygronext/shared layoutCard) as an SVG turned into a PNG, and hands it to the system share
 * sheet (iOS offers Save Image there). The firm is the one selected; the phone is typed here
 * (the API sends only the last four digits of the account's mobile) and kept in memory for this
 * firm until the app closes (nothing is written to the phone). No price, no GroNext name.
 */

/** The phone has no text measure: an average glyph width by weight, and the letter spacing. */
export function measureCard(text: string, font: CardFont): number {
  const em = font.weight >= 800 ? 0.6 : font.weight >= 600 ? 0.57 : 0.54;
  return text.length * font.size * (em + font.ls);
}

/**
 * The gap under the Share button: the platform's own, or the phone's navigation bar plus 10 when
 * that is taller. Owner 07-12: on older Android and Samsung phones the Home / Back buttons sat on
 * top of the Share button, because the gap ignored the bar.
 */
export function footPadBottom(os: string, insetBottom: number): number {
  return Math.max(os === 'ios' ? 28 : 14, insetBottom + 10);
}

/** The width and height of a WebP, JPEG or PNG from its first bytes; null when it is none of them. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length >= 30 && b[0] === 0x52 && b[8] === 0x57 && b[9] === 0x45) {
    const le = (i: number, n: number) => {
      let v = 0;
      for (let k = n - 1; k >= 0; k--) v = v * 256 + b[i + k]!;
      return v;
    };
    const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (kind === 'VP8 ') return { w: le(26, 2) & 0x3fff, h: le(28, 2) & 0x3fff };
    if (kind === 'VP8X') return { w: le(24, 3) + 1, h: le(27, 3) + 1 };
    if (kind === 'VP8L') {
      const bits = le(21, 4);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50) {
    const u = (i: number) =>
      ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    return { w: u(16), h: u(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i += 1;
        continue;
      }
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return { h: (b[i + 5]! << 8) | b[i + 6]!, w: (b[i + 7]! << 8) | b[i + 8]! };
      i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
    }
  }
  return null;
}

const sniff = (b: Uint8Array): string =>
  b[0] === 0x89 ? 'image/png' : b[0] === 0x52 ? 'image/webp' : 'image/jpeg';

export interface CardPictures {
  photo: { href: string; w: number; h: number } | null;
  logo: { href: string; w: number; h: number } | null;
}

/** The card's layout from a product, the firm, the phone and the pictures (pure). */
export function shareCardLayout(
  p: CardProduct,
  firm: CardFirm,
  phone: string,
  pics: CardPictures,
  withOffers = false,
): CardLayout {
  return layoutCard(
    {
      ...cardContent(p, firm, phone, withOffers),
      photo: pics.photo ? { w: pics.photo.w, h: pics.photo.h } : null,
      logo: pics.logo ? { w: pics.logo.w, h: pics.logo.h } : null,
    },
    measureCard,
  );
}

interface SvgShot {
  toDataURL: (cb: (b64: string) => void, o?: object) => void;
}

/** The app loads Inter in four files (400, 500, 600, 700); an 800 weight takes the bold one. */
const familyOf = (weight: number): string =>
  weight >= 700
    ? fontFamily.bold
    : weight >= 600
      ? fontFamily.semibold
      : weight >= 500
        ? fontFamily.medium
        : fontFamily.regular;

/** The card as an SVG, 1080 x 1350 in its own units; `size` scales it for the preview. */
export function ShareCardSvg({
  layout,
  pics,
  size = SHARE_CARD.w,
  innerRef,
}: {
  layout: CardLayout;
  pics: CardPictures;
  size?: number;
  innerRef?: React.Ref<SvgShot>;
}) {
  const { width: w, height: h } = layout;
  const b = layout.photoBox;
  return (
    <Svg ref={innerRef as never} width={size} height={(size * h) / w} viewBox={`0 0 ${w} ${h}`}>
      <Rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {pics.photo && b && (
        <SvgImage
          href={pics.photo.href}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          preserveAspectRatio="xMidYMid meet"
        />
      )}
      {layout.items.map((it, i) => {
        if (it.type === 'text')
          return (
            <SvgText
              key={i}
              x={it.x}
              y={it.y}
              fontSize={it.font.size}
              fontFamily={familyOf(it.font.weight)}
              letterSpacing={it.font.ls * it.font.size}
              fill={it.color}
              textAnchor={it.align === 'right' ? 'end' : 'start'}
            >
              {it.text}
            </SvgText>
          );
        if (it.type === 'rule')
          return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.t} fill={it.color} />;
        if (it.type === 'vrule')
          return <Rect key={i} x={it.x} y={it.y} width={it.t} height={it.h} fill={it.color} />;
        if (it.type === 'chip')
          return (
            <Rect
              key={i}
              x={it.x + 0.75}
              y={it.y + 0.75}
              width={it.w - 1.5}
              height={it.h - 1.5}
              rx={10}
              fill="#ffffff"
              stroke="#dddddd"
              strokeWidth={1.5}
            />
          );
        if (it.type === 'art')
          return (
            <SvgImage
              key={i}
              href={it.uri}
              x={it.x}
              y={it.y}
              width={it.w}
              height={it.h}
              preserveAspectRatio="xMidYMid meet"
            />
          );
        if (it.type === 'logo')
          return pics.logo ? (
            <SvgImage
              key={i}
              href={pics.logo.href}
              x={it.x}
              y={it.y}
              width={it.w}
              height={it.h}
              preserveAspectRatio="xMidYMid meet"
            />
          ) : null;
        return (
          // owner 28-11: iOS ignores x/y on a nested <Svg> (the icon sat in the corner and the phone
          // number after it was lost), so the icon is a moved and scaled group
          <G key={i} transform={`translate(${it.x} ${it.y}) scale(${it.size / 24})`}>
            <Path
              d={PHONE_ICON_PATH}
              stroke={CARD_INK}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </G>
        );
      })}
    </Svg>
  );
}

/** The phone typed for each firm, kept while the app is open (never written to the phone). */
const typed = new Map<string, string>();

async function loadPictures(p: CardProduct, photoId: string | null): Promise<CardPictures> {
  let photo: CardPictures['photo'] = null;
  let logo: CardPictures['logo'] = null;
  if (photoId !== null) {
    const b = await requestBytes(
      `/catalogue/photos/${encodeURIComponent(photoId)}?size=full`,
      'image/*',
    );
    const size = b.ok ? imageSize(b.bytes) : null;
    if (b.ok)
      photo = {
        href: `data:${sniff(b.bytes)};base64,${bytesToBase64(b.bytes)}`,
        w: size?.w ?? 1000,
        h: size?.h ?? 1000,
      };
  }
  const kit = cardLogo(p);
  if (kit) {
    const b = await requestBytes(brandLogoPath(kit.key, 'png'), 'image/png');
    if (b.ok) {
      const size = imageSize(b.bytes);
      if (size) logo = { href: `data:image/png;base64,${bytesToBase64(b.bytes)}`, ...size };
    }
  }
  return { photo, logo };
}

export function ShareCardSheet({
  product,
  firmName,
  firmCity = null,
  firmPhone = '',
  onClose,
}: {
  product: CardProduct;
  /** The firm selected ("Ordering for:") and its city when the API sends one. */
  firmName: string;
  firmCity?: string | null;
  /** The default phone (the person's own mobile); the dealer may change it. */
  firmPhone?: string;
  onClose: () => void;
}) {
  const firm: CardFirm = { name: firmName, phone: '', city: firmCity };
  const [phone, setPhone] = useState(typed.get(firmName) ?? firmPhone);
  const [pics, setPics] = useState<CardPictures | null>(null);
  const [making, setMaking] = useState(false);
  const [msg, setMsg] = useState('');
  // owner 28-11: the card plain, or with the customer offers (a tick, off by default)
  const [withOffers, setWithOffers] = useState(false);
  const hasOffers = cardOfferLines(product.offers ?? []).length > 0;
  const svg = useRef<SvgShot | null>(null);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const photoId = productSharePhotoId(product);
  const usable = phoneUsable(phone);
  // owner 28-11 ("share is not possible"): the phone is optional; only a half-typed number holds Share
  const blank = phone.trim() === '';
  const okPhone = blank || usable;
  const off = !okPhone || !pics || making;

  useEffect(() => {
    let live = true;
    void loadPictures(product, photoId).then((x) => {
      if (live) setPics(x);
    });
    return () => {
      live = false;
    };
  }, [product, photoId]);

  const layout = useMemo(
    () => (pics ? shareCardLayout(product, firm, phone, pics, withOffers && hasOffers) : null),
    [pics, product, phone, firm.name, firm.city, withOffers, hasOffers],
  );

  const snap = useCallback(() => {
    // the photo and logo draw a moment after layout: take the picture once they have
    setTimeout(() => {
      const s = svg.current;
      if (!s) return;
      s.toDataURL((b64) => {
        setMaking(false);
        // loaded on the tap, so the shop screens do not pull in the file system (as the photo share)
        void import('../account/pdf')
          .then((m) =>
            m.shareImage(base64ToBytes(b64), cardFileName(product).replace(/ card\.png$/, '')),
          )
          .catch(() => 'failed' as const)
          .then((res) => setMsg(res === 'ok' ? '' : 'The picture could not be shared. Try again.'));
      });
    }, 700);
  }, [product]);

  const share = () => {
    if (!okPhone || !pics) return;
    typed.set(firmName, phone);
    setMsg('');
    setMaking(true); // mounts the full-size SVG; onLayout below takes the picture
  };

  // the card on a grey mat (12 each side), as the web; its border never clipped
  // Ruling 483: on a wide window the sheet sits in the right half, clear of the open fold
  // Ruling 500: on the Duo a bottom sheet runs to the screen edge (the clock is at the top)
  const sheetRight = useStatusCorner() > 0 ? 0 : insets.right;
  const aside = sheetAsideMax(width, sheetRight);
  const prev = Math.min((aside ?? width) - 32 - 24, 340);
  return (
    <SheetModal onRequestClose={onClose}>
      <SheetScrim style={s.scrim}>
        <KeyboardAvoidingView
          style={[s.lift, { paddingLeft: insets.left, paddingRight: sheetRight }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <SheetOutside style={s.outside} onClose={onClose} />
          <SheetPanel
            style={[s.sheet, aside !== undefined && { alignSelf: 'flex-end', maxWidth: aside }]}
            onClose={onClose}
            accessibilityViewIsModal
          >
            <View style={s.head}>
              <Text style={s.title} accessibilityRole="header">
                Share with your customer
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={({ pressed }) => [s.x, pressed && pressedFx]}
              >
                <Icon name="close" size={22} color={t.ink900} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
              <View style={s.mat}>
                <View
                  style={[
                    s.preview,
                    {
                      width: prev,
                      height: (prev * (layout?.height ?? SHARE_CARD.h)) / SHARE_CARD.w,
                    },
                  ]}
                >
                  {pics && layout ? (
                    <ShareCardSvg layout={layout} pics={pics} size={prev} />
                  ) : (
                    <Text style={s.wait} accessibilityLiveRegion="polite">
                      Making the card…
                    </Text>
                  )}
                </View>
              </View>
              <Text style={s.label}>Store on the card</Text>
              <Text style={s.firm}>{firm.name}</Text>
              {hasOffers && (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: withOffers }}
                  onPress={() => setWithOffers((x) => !x)}
                  style={({ pressed }) => [s.tick, pressed && pressedFx]}
                >
                  <View style={[s.box, withOffers && s.boxOn]}>
                    {withOffers && <Icon name="check" size={16} color="#fff" />}
                  </View>
                  <Text style={s.tickText}>Add customer offers</Text>
                </Pressable>
              )}
              <Text style={s.label}>Phone number on the card</Text>
              <TextInput
                style={s.input}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                maxLength={20}
                placeholder="e.g. 98250 00000"
                accessibilityLabel="Phone number on the card"
                autoComplete="tel"
              />
              <Text style={s.hint}>
                {usable
                  ? 'Your customers call this number. No price is shown on the card.'
                  : blank
                    ? 'Optional: add the number your customers should call. No price is shown on the card.'
                    : 'This number looks incomplete.'}
              </Text>
              {msg !== '' && (
                <Text style={s.hint} accessibilityLiveRegion="polite">
                  {msg}
                </Text>
              )}
            </ScrollView>
            <View style={[s.foot, { paddingBottom: footPadBottom(Platform.OS, insets.bottom) }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: off }}
                disabled={off}
                onPress={share}
                style={({ pressed }) => [s.btn, off && s.btnOff, pressed && s.btnOn]}
              >
                <Icon
                  name={shareIcon()}
                  size={18}
                  color={t.btnText}
                />
                <Text style={s.btnText}>Share</Text>
              </Pressable>
            </View>
            {making && pics && layout && (
              <View style={s.offscreen} pointerEvents="none" onLayout={snap}>
                <ShareCardSvg layout={layout} pics={pics} innerRef={svg} />
              </View>
            )}
          </SheetPanel>
        </KeyboardAvoidingView>
      </SheetScrim>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  /** The keyboard lifts the sheet; the dim behind is the scrim's (Ruling 553). */
  lift: { flex: 1, justifyContent: 'flex-end' },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '92%',
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    paddingTop: 8,
    borderTopLeftRadius: r.sheet,
    borderTopRightRadius: r.sheet,
    backgroundColor: t.surface,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 4,
    paddingBottom: 6,
  },
  title: { flex: 1, fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  x: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 8, paddingHorizontal: 16, paddingBottom: 16, alignItems: 'stretch' },
  mat: {
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    backgroundColor: t.floor,
  },
  preview: {
    overflow: 'hidden',
    borderRadius: 6,
    backgroundColor: '#fff',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  wait: { textAlign: 'center', fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  label: { marginTop: 6, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink600 },
  firm: { fontFamily: fontFamily.bold, fontSize: 17, color: t.ink900 },
  input: {
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.line300,
    fontFamily: fontFamily.regular,
    fontSize: 17,
    color: t.ink900,
  },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 4 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: t.ink600,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: '#C45500', borderColor: '#C45500' },
  tickText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  hint: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  foot: {
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.line300,
    backgroundColor: t.surface,
  },
  btn: {
    minHeight: 48,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
  },
  btnOn: { backgroundColor: t.btnPrimaryPressed },
  btnOff: { opacity: 0.45 },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.btnText },
  offscreen: { position: 'absolute', left: -SHARE_CARD.w * 2, top: 0, width: SHARE_CARD.w },
});
