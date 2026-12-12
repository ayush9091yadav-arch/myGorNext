import { TEXT_CAP } from '../ui/ds';
import { PressScale } from '../ui/PressScale';
import { expoImage } from '../native/optional';
import { MOTION, animateTo, useAnimatedValue, useReduceMotionSafe } from '../ui/motion';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from 'react';
import {
  Animated,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ImageStyle,
  type StyleProp,
  type TextInputInstance,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { backIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band, useBleed } from '../ui/Bleed';
import {
  AUDIENCE_LABEL,
  EXPLAIN_STRINGS,
  OFFER_TYPE_LABEL,
  WITHHELD_TEXT,
  cardBadges,
  specTitle,
  clampStart,
  clampText,
  formatDmy,
  lastBoughtText,
  modelText,
  railCardWidth,
  PHONE_COLUMNS,
  rupees,
  searchHint,
  tileGrid,
  withText,
  type CategoryCode,
  type MenuTile,
  type OfferCard,
  type ProductBadge,
  type ProductCard,
  type ProductPrice,
  type PriceWithheld,
  offerTitleShown,
} from '@mygronext/shared';
import { apiUrl } from '../api/client';
import { BadgeList, CardBadges, badgeWords } from './Badges';
import { PrefetchFirst } from './prefetch';
import { QuickAdd } from '../ordering/ui';
import { AskPrice, onRequest } from './AskPrice';
import { ErrorState } from '../ui/EmptyState';
import { Icon, type IconName } from '../account/icons';
import { istParts, useCardRow, useSheetPad } from '../account/ui';
import type { AccountQuery } from '../account/useAccountQuery';
import { badge, cardGap, fontFamily, homeHero, light, r, t, TARGET } from '../theme';
import { az, priceParts } from '../amazon';
import type { Group } from './model';
import { BrandLogo, hasLogoFile } from './BrandLogo';
import { isBrandView } from '../brand/brandView';
import { GRID_GAP, SEARCH_MAX, gridCellPct } from '../ui/layout';
import { railVisible } from '../ui/layout';
import { useContentWidth, useGridColumns, useWindow } from '../ui/useLayout';
import { usePaneContentWidth, usePaneGrid } from '../ui/PaneWidth';
import { pressedFx } from '../ui/ds';

/**
 * The Shop's building blocks (plan 8), the app's version of the web's catalogue cards: the same
 * words and rules, laid out for a phone with the account screens' tokens. No stock and no "coming
 * soon": an empty block renders nothing. Ordering's controls come from ../ordering only.
 */

/** A neutral glyph per category, for a product or group without a photo. */
export const CATEGORY_GLYPH: Readonly<Record<CategoryCode, IconName>> = {
  IT: 'laptop',
  CE: 'tv',
  SDA: 'appliance',
  OTHER: 'box',
};

/** Owner 28-11: a product's own outline when it has no photo (a mixer grinder gets the mixer,
 *  a cooler the cooler, ...), else its category's. */
export function productGlyph(
  name: string | null | undefined,
  category?: CategoryCode | null,
): IconName {
  const n = name ?? '';
  for (const [re, icon] of PRODUCT_GLYPHS) if (re.test(n)) return icon;
  return category ? CATEGORY_GLYPH[category] : 'box';
}

/** Name patterns, most specific first (dishwasher before washer, air fryer before AC). */
const PRODUCT_GLYPHS: ReadonlyArray<readonly [RegExp, IconName]> = [
  [/mixer|grinder|juicer|blender/i, 'mixer'],
  [/air ?fryer/i, 'airfryer'],
  [/dish ?washer/i, 'dishwasher'],
  [/washing|washer/i, 'washer'],
  [/refrigerator|fridge/i, 'appliance'],
  [/cooler/i, 'cooler'],
  [/heater|geyser/i, 'heater'],
  [/\bfan\b/i, 'fan'],
  [/\biron\b/i, 'iron'],
  [/\bac\b|air ?condition/i, 'ac'],
  [/server/i, 'server'],
  [/tablet|\btab\b|ipad/i, 'tablet'],
  [/monitor|\baio\b|all[- ]in[- ]one|desktop/i, 'monitor'],
  [/laptop|notebook/i, 'laptop'],
  [/\btv\b|television/i, 'tv'],
];

/**
 * The image request's headers for catalogue photos (Ruling 133): the bearer, read once by the
 * signed-in tree. Photos are served to signed-in users only (decision 110).
 */
export const PhotoAuth = createContext<Record<string, string> | null>(null);

/**
 * Ruling 440: inside a brand store, product photos sit on white (Amazon's store pages); a box
 * without a photo stays the light grey with its category's outline icon. Home-hero redesign
 * (owner 11-12-2026): photos sit on white on every screen, as Home's tiles do (was false).
 */
export const PhotoOnWhite = createContext(true);

/**
 * Android review (owner 11-12-2026, "reduce the size of each product on Home"): Home's product
 * rows use a smaller tile, about two and a half across a phone, with the photo, a two-line name
 * and the price only (the model and spec lines stay on the lists and the product page).
 */
export const CompactTile = createContext(false);
function useCompactTile(): boolean {
  try {
    return useContext(CompactTile);
  } catch {
    return false;
  }
}

/** A product photo on a square tile; no photo, or one that fails, shows the glyph. */
export function Photo({
  id,
  size = 'thumb',
  glyph = 'box',
  label,
  style,
  name,
  blend,
  similar,
  src,
}: {
  /** An HP picture: its https link, loaded as it is (never with our sign-in headers). */
  src?: string;
  /**
   * Ruling 441: the panel colour the photo melts into (multiply, like Amazon's cut-outs): the
   * box takes the colour and the photo's white background takes it too.
   */
  blend?: string;
  id: string | null | undefined;
  size?: 'thumb' | 'full';
  glyph?: IconName;
  label?: string;
  /** Ruling 394: the box's own size or shape (a tile's square, a shorter card photo). */
  style?: StyleProp<ViewStyle>;
  /** Ruling 394: no photo shows this name in the square (a brand: never a logo) for the glyph. */
  name?: string;
  /** Owner 28-11: a similar product's photo (the item has none): labelled so. */
  similar?: boolean;
}) {
  const headers = useContext(PhotoAuth);
  const white = useContext(PhotoOnWhite);
  const [failed, setFailed] = useState<string | null>(null);
  // native feel (owner 11-12-2026): a photo fades in as it arrives (160 ms) instead of popping
  // in; Reduce Motion shows it at once. Without a renderer it is the plain Image.
  const fade = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  const AImage =
    fade && !reduce
      ? ((Animated as unknown as { Image?: typeof Image } | undefined)?.Image ?? undefined)
      : undefined;
  const Img = AImage ?? Image;
  const ExpoImg = expoImage();
  const photoSource =
    !id || src !== undefined
      ? { uri: src ?? '', cache: 'force-cache' as const }
      : {
          // Ruling 433 (point 78): a thumbnail is the card picture trimmed to the product
          uri: apiUrl(
            `/catalogue/photos/${encodeURIComponent(id)}?size=${size}${size === 'thumb' ? '&fit=trim' : ''}`,
          ),
          headers: headers ?? undefined,
          // Ruling 396: a photo's id changes when its bytes do, so a saved copy is always right:
          // iOS uses its disk copy at any age (offline too); Android's image pipeline (Fresco)
          // keeps its own disk cache by URL.
          cache: 'force-cache' as const,
        };
  const show = id && (src !== undefined || headers) && failed !== id;
  return (
    <View
      style={[
        u.photo,
        style,
        show && white && u.photoWhite,
        blend !== undefined && { backgroundColor: blend },
      ]}
    >
      {show ? (
        ExpoImg ? (
          // native feel wave 2: expo-image where the build has it (disk cache by URL, the native
          // cross-fade); the same picture, headers and fit
          <ExpoImg
            source={photoSource}
            cachePolicy="disk"
            transition={reduce ? 0 : 160}
            contentFit="contain"
            onError={() => setFailed(id)}
            style={[u.img, blend !== undefined && u.imgBlend]}
            accessible={!!label}
            accessibilityLabel={label}
          />
        ) : (
          <Img
            source={photoSource}
            onError={() => setFailed(id)}
            onLoad={AImage && fade ? () => animateTo(fade, 1, 160) : undefined}
            style={[
              u.img,
              blend !== undefined && u.imgBlend,
              AImage && fade ? ({ opacity: fade } as unknown as ImageStyle) : null,
            ]}
            resizeMode="contain"
            accessible={!!label}
            accessibilityLabel={label}
          />
        )
      ) : name ? (
        <Text style={u.photoName} numberOfLines={3} adjustsFontSizeToFit>
          {name}
        </Text>
      ) : (
        <Icon name={glyph} size={size === 'full' ? 64 : 40} color={t.ink500} />
      )}
      {show && similar && (
        <View style={u.similarTag} pointerEvents="none">
          <Text style={u.similarText} numberOfLines={1}>
            Similar product photo
          </Text>
        </View>
      )}
    </View>
  );
}

export type PriceView =
  { kind: 'price'; fig: string } | { kind: 'ask' } | { kind: 'held'; text: string } | null;

/**
 * Decision 102 / Ruling 114: a GST-inclusive figure, "Price on request" for NLC 0, or why a
 * price role sees none. Roles without prices get no price field at all, so nothing shows.
 */
export function priceView(p: { price?: ProductPrice; priceWithheld?: PriceWithheld }): PriceView {
  if (p.price)
    return p.price.amountInclGst === null
      ? { kind: 'ask' }
      : { kind: 'price', fig: rupees(p.price.amountInclGst) };
  if (p.priceWithheld) return { kind: 'held', text: WITHHELD_TEXT[p.priceWithheld] };
  return null;
}

/** The smallest share of 12px a model code may shrink to (10px; Ruling 422 a). */
export const MODEL_MIN_SCALE = 10 / 12;

/**
 * Owner 27-11-2026 (Amazon's own): a small raised "₹", the whole rupees large, the paise small
 * and raised ("₹1,07,799⁰⁰"; "00" when the figure has none). One row the screen reader reads as
 * the figure; a figure that is not rupees shows as it is.
 */
/** Home's tile (owner 11-12-2026): a whole-rupee price reads "₹76,110", no raised "00". */
export const WholePrice = createContext(false);

function useWholePrice(): boolean {
  // a price drawn outside a render (a test's plain call) reads as before
  try {
    return useContext(WholePrice);
  } catch {
    return false;
  }
}

export function PriceFig({ fig, size = 20 }: { fig: string; size?: number }) {
  const whole = useWholePrice();
  const parts = priceParts(fig);
  const line = Math.round(size * 1.2);
  if (parts !== null && whole && parts.paise === '00')
    return (
      <Text
        maxFontSizeMultiplier={TEXT_CAP.ui}
        style={[u.pf, { fontSize: size, lineHeight: line }]}
        accessibilityLabel={fig}
        testID="price"
      >
        {`${parts.sign}${parts.whole}`}
      </Text>
    );
  if (parts === null)
    return (
      <Text
        maxFontSizeMultiplier={TEXT_CAP.ui}
        style={[u.pf, { fontSize: size, lineHeight: line }]}
      >
        {fig}
      </Text>
    );
  const sup = Math.max(10, Math.round(size * 0.5));
  const supStyle = { fontSize: sup, lineHeight: sup + 2, marginTop: Math.round(size * 0.1) };
  return (
    <View style={u.pfRow} accessible accessibilityLabel={fig} testID="price">
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[u.pfSup, supStyle]}>
        {parts.sign}
      </Text>
      <Text
        maxFontSizeMultiplier={TEXT_CAP.ui}
        style={[u.pf, { fontSize: size, lineHeight: line }]}
      >
        {parts.whole}
      </Text>
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={[u.pfSup, supStyle]}>
        {parts.paise}
      </Text>
    </View>
  );
}

/**
 * The price line on a card. Ruling 424 (amends 422 c): the figure with "incl. GST" after it,
 * on its foot; nothing for a role without prices. `plain` (Home's cards): the figure alone.
 */
export function CardPrice({
  p,
  size = 20,
  plain = false,
}: {
  p: { price?: ProductPrice; priceWithheld?: PriceWithheld };
  size?: number;
  plain?: boolean;
}) {
  const v = priceView(p);
  if (!v) return null;
  if (v.kind === 'ask')
    return (
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={u.ask}>
        Price on request
      </Text>
    );
  if (v.kind === 'held')
    return (
      <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={u.held}>
        {v.text}
      </Text>
    );
  return (
    <View style={u.priceLine}>
      <PriceFig fig={v.fig} size={size} />
      {!plain && (
        <Text maxFontSizeMultiplier={TEXT_CAP.ui} style={u.gst}>
          {' '}
          incl. GST
        </Text>
      )}
    </View>
  );
}

/**
 * Ruling 424: the key-spec line ("Core i5 · 16 GB · 512 GB"), in at most `lines` lines that end
 * after a whole spec: an unseen copy is laid out and the last spec dropped until it fits; a spec
 * never breaks inside ("16 GB" stays together). Screen readers get the whole line.
 */
export function SpecText({
  line,
  lines = 2,
  style,
}: {
  line: string;
  lines?: number;
  style: StyleProp<TextStyle>;
}) {
  const parts = line.split(' · ').map((x) => x.replace(/ /g, '\u00a0'));
  const [width, setWidth] = useState(0);
  const [fit, setFit] = useState<{ line: string; width: number; n: number; done: boolean } | null>(
    null,
  );
  const cur = fit !== null && fit.line === line && fit.width === width ? fit : null;
  const n = cur?.n ?? parts.length;
  const shown = parts.slice(0, n).join(' · ');
  return (
    <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
      <Text style={style} numberOfLines={lines} accessibilityLabel={line}>
        {shown}
      </Text>
      {width > 0 && !cur?.done && (
        <Text
          key={n}
          style={[style, u.measure]}
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          onTextLayout={(e) => {
            const over = e.nativeEvent.lines.length > lines && n > 1;
            setFit({ line, width, n: over ? n - 1 : n, done: !over });
          }}
        >
          {shown}
        </Text>
      )}
    </View>
  );
}

/**
 * Ruling 422 (b): a title in at most `lines` lines that ends at a word, never mid-word. An unseen
 * copy is laid out at the box's width: when the whole title runs over, it keeps every word of the
 * first `lines` lines plus "…" (clampStart, clampText) and drops one word at a time until that
 * fits, so the lines stay full ("Laptop Asus FA506NCG-HN442W…", not "Laptop Asus…" over an empty
 * line), as the web does. `numberOfLines` stays as the fallback; screen readers get the whole text.
 */
export function ClampedName({
  children,
  lines,
  style,
  label,
}: {
  children: string;
  lines: number;
  style: StyleProp<TextStyle>;
  /** What screen readers hear (default: the whole text). */
  label?: string;
}) {
  const [width, setWidth] = useState(0);
  // n: words being tried (null: the whole title); done: the fit for this title and width
  const [fit, setFit] = useState<{
    text: string;
    width: number;
    n: number | null;
    done: boolean;
  } | null>(null);
  const cur = fit !== null && fit.text === children && fit.width === width ? fit : null;
  const trying = cur?.n ?? null;
  const shown = trying === null ? children : clampText(children, trying);
  return (
    <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
      <Text style={style} numberOfLines={lines} accessibilityLabel={label ?? children}>
        {cur?.done ? shown : children}
      </Text>
      {width > 0 && !cur?.done && (
        <Text
          key={`${trying ?? 'all'}`}
          style={[style, u.measure]}
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          onTextLayout={(e) => {
            const laid = e.nativeEvent.lines.map((l) => l.text);
            if (trying === null) {
              const start = clampStart(laid, lines);
              setFit({ text: children, width, n: start, done: start === null });
            } else if (laid.length > lines && trying > 1) {
              setFit({ text: children, width, n: trying - 1, done: false });
            } else {
              setFit({ text: children, width, n: trying, done: true });
            }
          }}
        >
          {shown}
        </Text>
      )}
    </View>
  );
}

/**
 * Study 1.7: a product card. Photo on a tile with at most two badges (Ruling 408: Offer,
 * Bestseller, New, Back in stock, Bundle), a 2-line name, the model, the bundle's add-ons and the
 * price for price roles.
 *
 * Ruling 422: every card has the same rows in the same places, so a rail or a grid lines up: the
 * title always takes two lines and ends at a word, the model line is always there (before any
 * "@"), the price comes next, and the "+ add-on" line sits under the price.
 */
export function ProductTile({
  p,
  onOpen,
  width,
  badges,
}: {
  /** Ruling 421: the badges in place of the card's usual two (a brand store rail). */
  badges?: readonly ProductBadge[];
  /** Ruling 415: a "Similar products" card carries its key specs (`why`). */
  p: ProductCard & { why?: string | null };
  onOpen: (id: string) => void;
  width?: number;
}) {
  const compact = useCompactTile();
  const spec = compact ? null : (p.why !== undefined ? p.why : p.specLine) || null;
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="link"
      accessibilityLabel={`${p.name}${badgeWords(badges ?? cardBadges(p))}`}
      onPress={() => onOpen(p.id)}
      style={[u.card, width === -1 ? u.cardFull : width !== undefined ? { width } : u.cardHalf]}
    >
      <View>
        {/* Ruling 440: no photo: the grey box with the category's outline icon */}
        <Photo
          id={p.photo?.id}
          similar={p.photo?.similar}
          style={u.cardPhoto}
          glyph={productGlyph(p.name, p.category)}
        />
        {/* Ruling 408: at most two badges, top-left (amends 343's offer badge). */}
        {badges ? <BadgeList list={badges} variant="card" /> : <CardBadges p={p} />}
      </View>
      {/* the model code is on the line under, so the title lines carry the specs; Ruling 424:
          with a spec line the title stops before "(" */}
      <ClampedName style={[u.name, compact && u.nameCompact]} lines={2} label={p.name}>
        {compact ? p.name : specTitle(p.name, modelText(p.model), spec)}
      </ClampedName>
      {/* Ruling 422 (a), amended by 424: the model whole, one size; a long code wraps onto a
          second line (never shrunk, never "…"); no line without a model, the foot is pinned */}
      {!compact && modelText(p.model) && (
        <Text style={u.sub} numberOfLines={2}>
          {modelText(p.model)}
        </Text>
      )}
      {/* Ruling 424: the key specs (a Similar card's `why`); no line and no gap without them */}
      {spec && <SpecText line={spec} style={u.spec} />}
      {/* the foot sits at the bottom, so prices line up across a rail */}
      <View style={u.foot}>
        {p.bundle && (
          <ClampedName style={u.with} lines={2}>
            {withText(p.bundle)}
          </ClampedName>
        )}
        <CardPrice p={p} size={compact ? 17 : 20} />
        {/* Ruling 433 (review point 30): "Price on request" has a next step */}
        {onRequest(p) && <AskPrice name={p.name} />}
      </View>
    </PressScale>
  );
}

/**
 * Ruling 424: a product as a list row on a phone (Shop, category, search): the photo on the left
 * with its badges, then the title (3 lines), model, spec line, price, add-on and a one-unit add.
 */
export function ProductRow({
  p,
  onOpen,
  addable = false,
  showLastBought = false,
}: {
  p: ProductCard;
  onOpen: (id: string) => void;
  addable?: boolean;
  /** Review P1 point 25: on Bought before, "Last bought 12-11-2026 · 5 units" under the model. */
  showLastBought?: boolean;
}) {
  const last = showLastBought ? lastBoughtText(p.lastBought) : null;
  const spec = p.specLine || null;
  const label = `${p.name}${badgeWords(cardBadges(p))}`;
  return (
    <View style={u.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        onPress={() => onOpen(p.id)}
        style={({ pressed }) => [u.rowMain, pressed && pressedFx]}
      >
        <View style={u.rowArt}>
          <Photo
            id={p.photo?.id}
            similar={p.photo?.similar}
            style={u.rowPhoto}
            glyph={productGlyph(p.name, p.category)}
          />
          <CardBadges p={p} />
        </View>
        <View style={u.rowBody}>
          <ClampedName style={u.rowName} lines={3} label={p.name}>
            {specTitle(p.name, modelText(p.model), spec)}
          </ClampedName>
          {modelText(p.model) && (
            <Text style={u.rowSub} numberOfLines={2}>
              {modelText(p.model)}
            </Text>
          )}
          {last && <Text style={u.last}>{last}</Text>}
          {spec && <SpecText line={spec} style={u.spec} />}
          <CardPrice p={p} size={22} />
          {p.bundle && (
            <ClampedName style={u.with} lines={1}>
              {withText(p.bundle)}
            </ClampedName>
          )}
        </View>
      </Pressable>
      {addable && priceView(p)?.kind === 'price' && (
        <View style={u.rowAdd}>
          <QuickAdd productId={p.id} name={p.name} />
        </View>
      )}
      {/* Ruling 433 (review point 30) */}
      {onRequest(p) && (
        <View style={u.rowAdd}>
          <AskPrice name={p.name} />
        </View>
      )}
    </View>
  );
}

/** Two columns of cards (lists). */
export function ProductGrid({
  items,
  onOpen,
  addable = false,
  rows = false,
  showLastBought = false,
  home = false,
}: {
  /** Search redesign (owner 11-12-2026): Home's tile (photo on white, whole-rupee price). */
  home?: boolean;
  items: readonly ProductCard[];
  onOpen: (id: string) => void;
  /** Plan 13: a one-unit add under each card with a price (only while ordering is on). */
  addable?: boolean;
  /** Ruling 424: list rows (Shop, category, search) instead of two columns of cards. */
  rows?: boolean;
  /** Review P1 point 25: the rows' "Last bought …" line (Bought before). */
  showLastBought?: boolean;
}) {
  // Ruling 460: a phone keeps today's two columns (and rows); a wide window shows 3 or 4 columns
  // Ruling 483: inside a pane the count follows the pane's width (still an even count)
  const { cols, wide } = usePaneGrid();
  // Wide, Shop/category/search lists are cards too (the rows are a phone's list); a list that
  // shows "Last bought" has no card line for it, so it stays rows inside the capped width.
  if (rows && !(wide && !showLastBought))
    return (
      <Band style={u.rows} accessibilityLabel="Products">
        <PrefetchFirst ids={items.map((p) => p.id)} />
        {items.map((p) => (
          <ProductRow
            key={p.id}
            p={p}
            onOpen={onOpen}
            addable={addable}
            showLastBought={showLastBought}
          />
        ))}
      </Band>
    );
  if (home)
    return (
      <PhotoOnWhite.Provider value>
        <WholePrice.Provider value>
          <ProductGrid items={items} onOpen={onOpen} addable={addable} />
        </WholePrice.Provider>
      </PhotoOnWhite.Provider>
    );
  return (
    <View style={[u.grid, wide && u.gridWide]} accessibilityLabel="Products">
      <PrefetchFirst ids={items.map((p) => p.id)} />
      {items.map((p) =>
        addable && priceView(p)?.kind === 'price' ? (
          // Ruling 422: the add sits at the foot, level across the row
          <View
            key={p.id}
            style={[
              wide
                ? { width: `${gridCellPct(cols)}%`, paddingHorizontal: GRID_GAP / 2 }
                : u.cardHalf,
              u.cardStack,
            ]}
          >
            <ProductTile p={p} onOpen={onOpen} width={-1} />
            <QuickAdd productId={p.id} name={p.name} />
          </View>
        ) : wide ? (
          <View
            key={p.id}
            style={{ width: `${gridCellPct(cols)}%`, paddingHorizontal: GRID_GAP / 2 }}
          >
            <ProductTile p={p} onOpen={onOpen} width={-1} />
          </View>
        ) : (
          <ProductTile key={p.id} p={p} onOpen={onOpen} />
        ),
      )}
    </View>
  );
}

/** Content width (pt) from which a product rail bleeds to its card's edge (phones keep their padding). */
const RAIL_BLEED_FROM = 520;

/** A rail of cards, about 2.5 showing so it plainly scrolls (study 1.10; Ruling 394). */
export function ProductRail({
  items,
  onOpen,
  badges,
  lead,
  bleed = true,
  home = false,
  addable = false,
}: {
  items: readonly (ProductCard & { why?: string | null })[];
  onOpen: (id: string) => void;
  /** Ruling 421: a brand store rail's badges for each card. */
  badges?: (p: ProductCard) => readonly ProductBadge[];
  /** Ruling 428: a lead tile before the cards (Home's Bundles and New launches). */
  lead?: (cardWidth: number) => ReactNode;
  /** false inside a coloured panel (the brand store's): the rail ends with the panel. */
  bleed?: boolean;
  /**
   * Home (owner 11-12-2026): the one Home tile, the photo straight on the white card (no grey
   * box), two whole cards and a clean peek, the row clipped at the card's own edge.
   */
  home?: boolean;
  /** Buy again on Home: the same one-unit add as Bought before's cards, under a priced card. */
  addable?: boolean;
}) {
  const cw = usePaneContentWidth();
  const sheetPad = useSheetPad();
  // Android review 11-12-2026: Home's tiles are smaller, about 2.5 across a phone
  const row = useCardRow(2, 4, home ? 'half' : undefined);
  const width = home ? row.width : railCardWidth(cw, railVisible(cw));
  const tiles = items.map((p) =>
    addable && priceView(p)?.kind === 'price' ? (
      <View key={p.id} style={[{ width }, u.cardStack]}>
        <ProductTile p={p} onOpen={onOpen} width={-1} badges={badges?.(p)} />
        <QuickAdd productId={p.id} name={p.name} />
      </View>
    ) : (
      <ProductTile key={p.id} p={p} onOpen={onOpen} width={width} badges={badges?.(p)} />
    ),
  );
  if (home)
    return (
      <PhotoOnWhite.Provider value>
        <WholePrice.Provider value>
          <CompactTile.Provider value>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={row.scroll}
              contentContainerStyle={row.content}
              decelerationRate="fast"
              snapToInterval={width + 10}
              accessibilityLabel="Products"
            >
              <PrefetchFirst ids={items.map((p) => p.id)} />
              {lead?.(width)}
              {tiles}
            </ScrollView>
          </CompactTile.Provider>
        </WholePrice.Provider>
      </PhotoOnWhite.Provider>
    );
  return (
    <EdgeScroll
      horizontal
      showsHorizontalScrollIndicator={false}
      // Ruling 511: from a Fold's width the rail runs on through its card's 16 pt padding to the
      // card's edge, so the cut-off last card reads as "scroll" (its own paddingRight keeps the gutter)
      style={bleed && cw >= RAIL_BLEED_FROM ? { marginRight: -(16 + sheetPad) } : undefined}
      contentContainerStyle={u.rail}
      snapToInterval={width + 10}
    >
      <PrefetchFirst ids={items.map((p) => p.id)} />
      {lead?.(width)}
      {tiles}
    </EdgeScroll>
  );
}

/**
 * Type and audience chips: "Card cashback", "For your customers". A brand login has no
 * customers of its own, so there the customer chip reads "For customers".
 */
export function OfferChips({ o }: { o: Pick<OfferCard, 'type' | 'audience'> }) {
  const audience =
    o.audience === 'customers' && isBrandView() ? 'For customers' : AUDIENCE_LABEL[o.audience];
  return (
    <View style={u.ochips}>
      <Text style={u.ochip}>{OFFER_TYPE_LABEL[o.type]}</Text>
      <Text style={[u.ochip, o.audience === 'partners' && u.ochipP]}>{audience}</Text>
    </View>
  );
}

/**
 * The offer card (decision 120): brand, headline, title, chips, end date. Never a button. In the
 * brand's own store (Ruling 421) the brand label gives way to an "Offer" badge, and the card ends
 * with "See offer".
 */
export function OfferTile({
  o,
  onOpen,
  width,
  inStore = false,
}: {
  o: OfferCard;
  onOpen: (id: string) => void;
  width?: number;
  inStore?: boolean;
}) {
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="link"
      accessibilityLabel={`${o.brand.name}: ${o.headline}. ${offerTitleShown(o.title, o.brand.name)}`}
      onPress={() => onOpen(o.id)}
      style={[u.oc, inStore && u.ocStore, width !== undefined ? { width } : null]}
    >
      {/* owner 11-12-2026: no "Customer offer" badge anywhere (in a brand's store the brand is
          already known, so the card starts with the headline) */}
      {inStore ? null : (
        // Ruling 423: the brand's logo where it has one (the card's label reads its name)
        <View style={u.ocLogo}>
          {hasLogoFile(o.brand.slug) ? (
            <BrandLogo slug={o.brand.slug} box={{ w: 84, h: 24 }} fill={0.6} />
          ) : (
            <Text style={u.ocBrand}>{o.brand.name}</Text>
          )}
        </View>
      )}
      {/* review P1 point 43: the headline in up to three lines and the title in two, each cut
          only at a word; a brand store's card as before */}
      {inStore ? (
        <>
          <Text style={[u.ocHead, u.ocHeadStore]} numberOfLines={2}>
            {o.headline}
          </Text>
          <Text style={u.ocTitle} numberOfLines={1}>
            {offerTitleShown(o.title, o.brand.name)}
          </Text>
        </>
      ) : (
        <>
          <ClampedName style={u.ocHead} lines={3}>
            {o.headline}
          </ClampedName>
          <ClampedName style={u.ocTitle} lines={2}>
            {offerTitleShown(o.title, o.brand.name)}
          </ClampedName>
        </>
      )}
      <OfferChips o={o} />
      <Text style={[u.sub, inStore && u.ocDate]}>Valid to {formatDmy(o.validTo)}</Text>
      {inStore && <Text style={u.link}>See offer</Text>}
    </PressScale>
  );
}

/** A compact offer row (the product page). */
export function OfferRow({ o, onOpen }: { o: OfferCard; onOpen: (id: string) => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => onOpen(o.id)}
      style={({ pressed }) => [u.orow, pressed && pressedFx]}
    >
      <View style={u.orowMain}>
        <Text style={u.orowHead}>
          {o.headline} <Text style={u.orowBrand}>{o.brand.name}</Text>
        </Text>
        <Text style={u.orowTitle} numberOfLines={2}>
          {offerTitleShown(o.title, o.brand.name)}
        </Text>
        <Text style={u.sub}>
          {OFFER_TYPE_LABEL[o.type]} · {AUDIENCE_LABEL[o.audience]} · Valid to{' '}
          {formatDmy(o.validTo)}
        </Text>
      </View>
      <Icon name="chevron" size={18} color={t.ink600} />
    </Pressable>
  );
}

const itemsText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/**
 * Ruling 394: tiles three to a row, Amazon's menu look: a photo in a light square (72–84 px,
 * no card, border or shadow) and a centred 2-line label under it. `width`: the row's width
 * (default the screen less a sheet's padding).
 */
export function TileGrid({
  tiles,
  onOpen,
  width,
  glyph = 'box',
  label,
  columns,
  wordmarks,
}: {
  tiles: readonly MenuTile[];
  onOpen: (tile: MenuTile) => void;
  width?: number;
  glyph?: IconName;
  label?: string;
  /** Tiles a row (three when not given). */
  columns?: number;
  /**
   * Owner 27-11: brand tiles show the brand's logo (a store's or a filtered list's), else the
   * name as a clean wordmark on white, never a product photo.
   */
  wordmarks?: boolean;
}) {
  const screen = useContentWidth();
  // Ruling 460: unless a screen gives its own count, 3 tiles a row (4 on an expanded window)
  const wideCols = useGridColumns(PHONE_COLUMNS);
  const g = tileGrid(width ?? screen - 32, columns ?? wideCols);
  const brandOf = (x: MenuTile): string | undefined =>
    'brand' in x.open ? x.open.brand : 'list' in x.open ? x.open.list.brand : undefined;
  return (
    <View style={u.tiles} accessibilityLabel={label}>
      {tiles.map((x) => (
        <Pressable
          key={x.key}
          accessibilityRole="link"
          accessibilityLabel={x.a11y ? `${x.label}, ${x.a11y}` : x.label}
          onPress={() => onOpen(x)}
          style={({ pressed }) => [u.tile, { width: g.tile }, pressed && pressedFx]}
        >
          {x.logo !== undefined && 'brand' in x.open && hasLogoFile(x.open.brand) ? (
            // Ruling 423: a brand tile shows the brand's official logo on white
            <View style={[u.logoTile, { width: g.photo, height: g.photo }]}>
              <BrandLogo
                slug={x.open.brand}
                box={{ w: g.photo * 0.8, h: g.photo * 0.5 }}
                fill={0.5}
              />
            </View>
          ) : wordmarks && x.key.startsWith('b-') ? (
            <View style={[u.logoTile, u.wordTile, { width: g.photo, height: g.photo }]}>
              {brandOf(x) !== undefined && hasLogoFile(brandOf(x)!) ? (
                <BrandLogo
                  slug={brandOf(x)!}
                  box={{ w: g.photo * 0.8, h: g.photo * 0.5 }}
                  fill={0.5}
                />
              ) : (
                <Text style={u.wordmark} numberOfLines={1} adjustsFontSizeToFit>
                  {x.label.toUpperCase()}
                </Text>
              )}
            </View>
          ) : (
            <Photo
              id={x.photo}
              glyph={glyph}
              name={x.key.startsWith('b-') ? x.label : undefined}
              style={{ width: g.photo, height: g.photo }}
            />
          )}
          <Text style={u.tileName} numberOfLines={2}>
            {x.label}
          </Text>
          {x.model !== undefined && (
            <Text style={u.tileModel} numberOfLines={1}>
              {x.model}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

/** A section heading in the menu pane: the title, a dashed rule (Amazon's), and a link. */
export function PaneHead({
  title,
  link,
  onLink,
}: {
  title: string;
  link?: string;
  onLink?: () => void;
}) {
  return (
    <View style={u.paneHead}>
      <Text style={u.paneTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={u.paneRule} />
      {link && onLink && (
        <Pressable accessibilityRole="link" onPress={onLink} hitSlop={8}>
          <Text style={u.link}>{link}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Item groups as photo tiles, 3 across (study 1.6 on Home, 1.18 in Shop; Ruling 394). */
export function GroupTiles({
  groups,
  onOpen,
  width,
}: {
  groups: readonly Group[];
  onOpen: (g: Group) => void;
  width?: number;
}) {
  const by = new Map(groups.map((g) => [`g-${g.category}-${g.slug}`, g]));
  return (
    <TileGrid
      width={width}
      glyph={groups[0] ? CATEGORY_GLYPH[groups[0].category] : 'box'}
      tiles={groups.map((g) => ({
        key: `g-${g.category}-${g.slug}`,
        label: g.name,
        photo: g.photo?.id ?? null,
        open: { list: { category: g.category, group: g.slug } },
        a11y: itemsText(g.count),
      }))}
      onOpen={(x) => {
        const g = by.get(x.key);
        if (g) onOpen(g);
      }}
    />
  );
}

/** Study 1.1: the search field at the top of Home and Shop; products only (Ruling 132). */
export function SearchField({
  value,
  onChange,
  onSubmit,
  right,
  onFocus,
  onBlur,
  inputRef,
  focusKey = 0,
  onOpen,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  /** Ruling 393: what sits at the end of the band on Home (the bell), inside the same band. */
  right?: ReactNode;
  /** Ruling 406: the search history shows while the field is focused and empty. */
  onFocus?: () => void;
  onBlur?: () => void;
  inputRef?: Ref<TextInputInstance>;
  /** App shortcuts (owner 23-11-2026): each new value above 0 focuses the box (the Search action). */
  focusKey?: number;
  /**
   * Ruling 439: a tap on the box opens the full-screen search instead of typing here (Home and
   * Shop's band); the box then only shows what was searched.
   */
  onOpen?: () => void;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // Ruling 422 (f): the hint is whole; Home's band also holds the bell, so it needs the short one
  // Ruling 469: on a wide window the field is held to SEARCH_MAX, so the hint follows that width
  const win = useWindow();
  const cw = useContentWidth();
  const screen = win.wide ? Math.min(cw, 520) : cw;
  const hint = searchHint(right !== undefined ? screen - 48 : screen);
  useEffect(() => {
    if (focusKey > 0) input.current?.focus();
  }, [focusKey]);
  return (
    <View
      style={[u.searchBand, right !== undefined && u.searchBandTop, win.wide && u.searchBandWide]}
    >
      <Pressable
        style={({ pressed }) => [u.search, win.wide && u.searchWide, pressed && pressedFx]}
        disabled={!onOpen}
        onPress={onOpen}
        accessible={!!onOpen}
        accessibilityRole={onOpen ? 'search' : undefined}
        accessibilityLabel={onOpen ? 'Search products' : undefined}
      >
        <Icon name="search" size={20} color={t.ink700} />
        <TextInput
          maxFontSizeMultiplier={TEXT_CAP.ui}
          editable={!onOpen}
          ref={(el) => {
            input.current = el;
            if (typeof inputRef === 'function') inputRef(el);
            else if (inputRef) inputRef.current = el;
          }}
          value={value}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={hint}
          placeholderTextColor={t.ink600}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          maxLength={120}
          accessibilityLabel="Search products"
          style={[u.searchInput, onOpen && u.searchInputShown]}
        />
      </Pressable>
      {right}
    </View>
  );
}

/**
 * "‹ Laptops": the way back on a Shop screen (Android Back does the same). `spelled` (Ruling 450,
 * the product page) shows "‹ Back to Home", so it never reads as a second Home button.
 */
export function BackRow({
  label,
  onPress,
  spelled = false,
  join = false,
}: {
  label: string;
  onPress: () => void;
  spelled?: boolean;
  /**
   * The page's title band comes right under this row: the two read as one page head, with no
   * grey gap between them (the row gives up the list's 8 pt gap).
   */
  join?: boolean;
}) {
  const bleed = useBleed();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Back to ${label}`}
      onPress={onPress}
      style={({ pressed }) => [bleed(join ? [u.back, u.backJoin] : u.back), pressed && pressedFx]}
    >
      <Icon name={backIcon()} size={18} color={t.link} />
      <Text style={u.backText} numberOfLines={1}>
        {spelled && !/^back\b/i.test(label) ? `Back to ${label}` : label}
      </Text>
    </Pressable>
  );
}

/** Loading, not set up, not found or failed: the calm line in place of a Shop screen. */
export function CatalogueNotice({
  q,
  notFound = 'This product is not in the catalogue.',
  loading,
}: {
  q: AccountQuery<unknown>;
  notFound?: string;
  /** Ruling 406: the screen's skeleton on a first load, in place of the line. */
  loading?: ReactNode;
}) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      return loading ?? <Text style={u.notice}>Loading the catalogue…</Text>;
    case 'not_synced':
    case 'stale':
      return <Text style={u.notice}>The catalogue is being set up.</Text>;
    case 'not_found':
      return <Text style={u.notice}>{notFound}</Text>;
    case 'error':
      // review P1 point 64: the error block (busy says busy, never "check your connection")
      return <ErrorState what="The catalogue" code={q.code} onRetry={q.retry} />;
  }
}

const HOUR_MS = 60 * 60_000;

/** Decisions 110 and 123: one quiet "updated" line once the data is over an hour old. */
export function UpdatedLine({ asOf, what }: { asOf?: string; what: 'Catalogue' | 'Offers' }) {
  if (!asOf || Date.now() - new Date(asOf).getTime() <= HOUR_MS) return null;
  const { date, time } = istParts(asOf);
  return (
    <Text style={u.asof}>
      {what} updated {date}, {time}
    </Text>
  );
}

/** A quiet note line (no-price roles, a refused price order). */
export function Note({ children }: { children: ReactNode }) {
  return <Text style={u.note}>{children}</Text>;
}

/** A plain link in amber ink. */
export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={onPress}
      style={({ pressed }) => [u.linkBox, pressed && pressedFx]}
      hitSlop={6}
    >
      <Text style={u.link}>{label}</Text>
      <Icon name="chevron" size={16} color={t.link} />
    </Pressable>
  );
}

/** Ruling 416: "Explain to customer" (the product page's offers, the offer page). */
export function ExplainLink({ onPress }: { onPress: () => void }) {
  // The explainer is a store's selling tool (its price and shop name on a customer card): not
  // drawn in a brand login.
  if (isBrandView()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [u.explain, pressed && u.explainOn]}
    >
      <Icon name="help" size={16} color={t.btnText} />
      <Text style={u.explainText}>{EXPLAIN_STRINGS.en.button}</Text>
    </Pressable>
  );
}

export const u = StyleSheet.create({
  // owner 28-11: the label on a similar product's photo
  similarTag: {
    position: 'absolute',
    bottom: 6,
    alignSelf: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: 'rgba(15,17,17,0.72)',
  },
  similarText: { color: '#fff', fontSize: 12, fontFamily: fontFamily.semibold },
  explain: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    marginTop: 12,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    backgroundColor: t.btnSecondary,
  },
  // owner 12-12-2026: no grey press tint
  explainOn: {},
  explainText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.btnText },
  photoWhite: { backgroundColor: '#FFFFFF' },
  photo: {
    aspectRatio: 1,
    borderRadius: r.tile,
    backgroundColor: t.photoBg, // Ruling 407: Amazon-style light grey photo box
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // Ruling 433 (point 78): the trimmed product's longer side fills 86% of the box, centred
  img: { width: '86%', height: '86%' },
  imgBlend: { width: '94%', height: '94%', mixBlendMode: 'multiply' },
  photoName: {
    paddingHorizontal: 6,
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    fontSize: 12,
    lineHeight: 15,
    color: t.ink900,
  },
  // Ruling 394: a shorter photo and tighter lines, so two cards a row do not look big.
  cardPhoto: { aspectRatio: 1.25 },
  card: { gap: 2, paddingBottom: 4 },
  cardHalf: { width: '48.5%' },
  cardFull: { width: '100%' },
  cardStack: { justifyContent: 'space-between' },
  name: {
    marginTop: 5,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink900,
  },
  nameCompact: { fontSize: 13, lineHeight: 17 },
  // the unseen copy a clamped title is laid out in
  measure: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0 },
  // Ruling 424: the model, 13px semibold and dark (amends 422's 12px grey)
  sub: {
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink900,
  },
  // Ruling 424: the key-spec line; review P1 point 11: 13px in #3D4141 (Amazon's darker grey),
  // readable in sunlight
  spec: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: light.text2 },
  // review P1 point 25: Bought before's "Last bought 12-11-2026 · 5 units"
  last: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: light.text2 },
  // Ruling 424: the add-on line and the price sit at the card's foot
  foot: { marginTop: 'auto', paddingTop: 2, gap: 2 },
  with: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 16, color: t.ink700 },
  priceLine: { marginTop: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  pfRow: { flexDirection: 'row', alignItems: 'flex-start' },
  pf: { fontFamily: fontFamily.medium, color: t.btnText, fontVariant: ['tabular-nums'] },
  pfSup: { fontFamily: fontFamily.medium, color: t.btnText },
  gst: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 18, color: t.ink600 },
  // Ruling 424: a product as a list row on a phone
  rows: { marginHorizontal: -10, backgroundColor: t.surface },
  // owner 27-11 (Amazon's results): a 120 pt photo on light grey at left, tighter rows
  row: {
    // Ruling 511: the 16 pt page gutter, like the headings above the list (6 card margin + 10)
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
    backgroundColor: t.surface,
  },
  rowMain: { flexDirection: 'row', gap: 12 },
  rowArt: { width: 120 },
  rowPhoto: {
    width: 120,
    height: 120,
    aspectRatio: undefined,
    borderRadius: 4,
    backgroundColor: az.photo,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowName: {
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 21,
    color: t.ink900,
  },
  rowSub: {
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink900,
  },
  rowAdd: { marginLeft: 132 },
  ask: { marginTop: 2, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink700 },
  held: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  // Ruling 460: 3 or 4 columns on a wide window, cards left to right with a fixed gap
  gridWide: { justifyContent: 'flex-start', marginHorizontal: -GRID_GAP / 2 },
  rail: { gap: 10, paddingRight: 16 },
  ochips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ochip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: r.badge,
    overflow: 'hidden',
    // home-hero redesign: an outlined chip, no grey fill
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
    fontFamily: fontFamily.medium,
    fontSize: 12, // review P1 point 11
    color: t.ink700,
  },
  ochipP: { backgroundColor: t.amber100, color: t.amber800 },
  oc: {
    gap: 6,
    padding: 14,
    // home-hero redesign (owner 11-12-2026): no grey box inside the card; a white tile with a
    // hairline edge (was the `band` fill)
    borderRadius: r.tile,
    borderWidth: 1,
    borderColor: t.line200,
    backgroundColor: t.cardBg,
  },
  ocBrand: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: t.ink700,
  },
  ocHead: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 25, color: t.ink900 },
  // Ruling 421: the offer in its brand's store, a white card of one height
  ocStore: { minHeight: 200, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line300 },
  ocBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
    // review P0 point 5: the quiet grey Customer offer chip, as on the product cards
    backgroundColor: badge.offerBg,
    color: badge.offerFg,
    borderWidth: 1,
    borderColor: badge.offerEdge,
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    lineHeight: 16,
  },
  ocHeadStore: { fontSize: 18, lineHeight: 24 },
  ocDate: { marginTop: 'auto' },
  ocTitle: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19, color: t.ink700 },
  orow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
    minHeight: TARGET,
  },
  orowMain: { flex: 1, gap: 2 },
  orowHead: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  orowBrand: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  orowTitle: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink700 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 16 },
  tile: { alignItems: 'center' },
  logoTile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
  },
  wordTile: { borderWidth: 1, borderColor: t.line300, paddingHorizontal: 6 },
  wordmark: {
    fontFamily: fontFamily.bold,
    fontSize: 15,
    letterSpacing: 0.9,
    color: t.ink900,
    textAlign: 'center',
  },
  ocLogo: { minHeight: 24, justifyContent: 'center', alignItems: 'flex-start' },
  tileModel: {
    marginTop: 2,
    textAlign: 'center',
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: t.ink900,
  },
  tileName: {
    marginTop: 6,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 17,
    color: t.ink900,
  },
  paneHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  paneTitle: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  paneRule: { flex: 1, borderTopWidth: 1, borderStyle: 'dashed', borderColor: t.line300 },
  /**
   * Ruling 393 (owner 23-11: "search + bell icon not looking good"): one band with the bell
   * inside it, centred on the field, one colour and one hairline. Ruling 410: the band is the
   * light search band (t.searchBand) and the field is white (t.cardBg) with a grey edge.
   */
  // Home preview (owner 11-12-2026): a white band, a soft grey rounded field, no edges
  searchBand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 12,
    paddingTop: 2,
    paddingBottom: 8,
    backgroundColor: t.cardBg,
  },
  /** On Home the band is the top bar itself, which already draws the hairline. */
  searchBandTop: { paddingRight: 2, borderBottomWidth: 0 },
  // Ruling 469: wide window, the field and the bell sit together, centred
  searchBandWide: { justifyContent: 'center' },
  searchWide: { maxWidth: SEARCH_MAX },
  // Owner 27-11 (Amazon): a 44 pt field, 8 radius, a 1 px grey edge
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: az.searchHeight,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: homeHero.searchField,
  },
  searchInput: {
    flex: 1,
    height: az.searchHeight - 2,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  /** Ruling 439: the band's box only shows; the tap is the band's (it opens the search). */
  searchInputShown: { pointerEvents: 'none' },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: TARGET,
    paddingHorizontal: 12,
    backgroundColor: t.surface,
  },
  backJoin: { marginBottom: -cardGap },
  backText: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  linkBox: { flexDirection: 'row', alignItems: 'center', minHeight: TARGET },
  asof: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: t.ink600,
  },
  note: {
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink600,
  },
});
