/**
 * @mygronext/ui: the design token values, one copy for web and app (Ruling 210). The app's
 * `theme.ts` re-exports this module; the web keeps them as CSS custom properties in
 * apps/web/src/styles/tokens.css, and test/tokens-drift.test.ts fails when the two differ.
 *
 * Token values mirror apps/web/src/styles/tokens.css so web and app match.
 *  Light theme (21-11-2026), Amazon-style page since Ruling 410 (owner 23-11-2026: "Amazon is
 *  grey-white with yellow buttons"): a grey-white page (`pageBg`) with content in white cards
 *  (`cardBg`) and small gaps between them, a light search band with a white field, Amazon's
 *  yellow (`btnPrimary`, Add to cart) and orange-yellow (`btnBuy`, the stronger step) buttons with
 *  dark text, white secondary buttons with a grey edge. GroNext amber stays for the logo, links
 *  and accents, badges and the active tab. Light mode only. See docs/design-tokens.md. */
export const space = { 1: 2, 2: 4, 3: 8, 4: 12, 5: 16, 6: 24, 7: 32 } as const;
export const radius = { sm: 4, md: 6, lg: 8, pill: 999 } as const;
/** `input` stays 16 to match web (phones never zoom a 16px field). */
export const fontSize = {
  xs: 12,
  sm: 13,
  base: 14,
  lg: 16,
  xl: 18,
  '2xl': 22,
  '3xl': 26,
  input: 16,
} as const;

export const brand = {
  black: '#171717',
  amber: '#F49A0F',
  gold: '#FFCC00',
  grey: '#888888',
  white: '#FFFFFF',
} as const;

/** Inter weights bundled with the app (@expo-google-fonts/inter); system font until loaded. */
export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export interface Palette {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  text2: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  inputEdge: string;
  primary: string;
  primaryHover: string;
  onPrimary: string;
  cta: string;
  ctaHover: string;
  onCta: string;
  accent: string;
  onAccent: string;
  danger: string;
  focus: string;
  tint: string;
  tintEdge: string;
  noteBg: string;
  noteEdge: string;
  tabActive: string;
  /** The top bar's gradient, top to bottom: bar, then tabs. */
  barTop: string;
  barMid: string;
  barEnd: string;
}

export const light: Palette = {
  bg: '#EAEDED',
  surface: '#FFFFFF',
  surface2: '#F0F2F2',
  text: '#0F1111',
  text2: '#3D4141',
  textMuted: '#565959',
  border: '#E3E6E6',
  borderStrong: '#D5D9D9',
  inputEdge: '#888C8C',
  primary: '#F49A0F',
  primaryHover: '#DC8A0C',
  onPrimary: '#0F1111',
  cta: '#FFA41C',
  ctaHover: '#FA8900',
  onCta: '#0F1111',
  accent: '#8A5A00',
  onAccent: '#FFFFFF',
  danger: '#B42318',
  focus: '#8A5A00',
  tint: '#FFF4CC',
  tintEdge: '#8A5A00',
  noteBg: '#FFF8E1',
  noteEdge: '#F3DC9B',
  tabActive: '#B87400',
  barTop: '#EAEDED',
  barMid: '#EAEDED',
  barEnd: '#EAEDED',
};

/** A card's shadow (iOS) and elevation (Android): 0 1px 2px rgba(15,17,17,.08) on the web. */
export const cardShadow = {
  shadowColor: '#0F1111',
  shadowOpacity: 0.08,
  shadowRadius: 2,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
} as const;

/**
 * The sign-in screens' values (docs/design/login-values.md, direction F), shared with the web's
 * login.css. Owner-approved; unchanged by the light theme. Every touch target is at least 44pt.
 */
export const ink = {
  ink: '#000000',
  ink2: '#3D3D3D',
  mute: '#5C5C5C',
  tone: '#F4F4F2',
  field: '#888888',
  line: '#DADAD6',
  lineBar: '#E6E6E2',
  lineSoft: '#E2E2DE',
  yellow: '#FECC00',
  yellowSoft: '#FFF6CC',
  error: '#B42318',
  errorBg: '#FEF3F2',
  success: '#0B6B3A',
  disabledBg: '#ECECEA',
  disabledText: '#595959',
  placeholder: '#767676',
  white: '#FFFFFF',
  heroBg: '#000000',
  pill: '#1C1C1C',
} as const;

export const TARGET = 44;
/** ease-out-expo, as in the web's transitions. */
export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/**
 * The account screens' tokens (design study 21-11-2026, decision 90), the same values as the
 * web's tokens.css: amber the only button colour (black text), gold for highlights only, a
 * red/green pair for owed and credit. Ruling 410 (amends 387): the page (`floor` = `pageBg`) is
 * Amazon's grey-white and content sits in white cards (`cardBg`); `band` and `tile` stay a light
 * neutral grey inside cards. Buttons use the `btn*` tokens below, never amber or gold; amber is
 * for brand marks, accents, badges and the active tab. Light mode only.
 */
export const t = {
  ink900: '#171717',
  ink700: '#3F3B35',
  ink600: '#5F5A52',
  ink500: '#888888',
  line300: '#DDDDDD',
  line200: '#EBEBEB',
  floor: '#EAEDED',
  tile: '#F5F5F5',
  /** Ruling 407: the box behind every product photo (Amazon-style); decorative, never text-only. */
  photoBg: '#F7F7F7',
  surface: '#FFFFFF',
  band: '#F5F5F5',
  amber500: '#F49A0F',
  amber600: '#EC9A00',
  amber100: '#FFF0C7',
  amber800: '#7A4E00',
  gold400: '#FFCC00',
  age2: '#D9822B',
  age3: '#C2410C',
  red700: '#B42318',
  red50: '#FDECEA',
  green700: '#0B6B3A',
  green50: '#E7F3EC',
  noteBg: '#FFF8E3',
  noteEdge: '#F0D58A',
  /* Ruling 410: the Amazon-style page, cards and buttons. The single place these colours live. */
  /** The page behind the cards (Home, lists, Shop): Amazon's grey-white. */
  pageBg: '#EAEDED',
  /** Cards and sections that sit on the page. */
  cardBg: '#FFFFFF',
  /** The band behind the search field and the top bar; the field itself is `cardBg`. */
  searchBand: '#EAEDED',
  /** "Add to cart" and the other main buttons: warm amber (owner 11-12-2026), dark text (9.5:1). */
  btnPrimary: '#F49A0F',
  btnPrimaryPressed: '#DC8A0C',
  /** The stronger step: "Proceed to review", "Send order request", "Buy again" (9.6:1). */
  btnBuy: '#FFA41C',
  btnBuyPressed: '#FA8900',
  /** Text and icons on btnPrimary and btnBuy. */
  btnText: '#0F1111',
  /** Secondary buttons: white, light grey edge. */
  btnSecondary: '#FFFFFF',
  btnSecondaryEdge: '#D5D9D9',
  btnSecondaryPressed: '#F7FAFA',
  /** Ruling 452: links on You, the Switch Business Partner sheet and Orders (5.2:1 on white). */
  // owner 11-12-2026 (home-hero redesign): text links are ink, never teal (was #007185 / #005A6A)
  link: '#171717',
  linkPressed: '#3F3B35',
  /**
   * Owner 27-11 (checkout "looks like AI"): Amazon's chosen radio row, a light tint and a thin
   * peach edge; the filled radio is the sign, the tint only marks the row. A chosen day or time
   * chip takes the edge a step darker (`selectChipEdge`) so a lone chip still reads as chosen.
   */
  // owner 11-12-2026 (home-hero redesign, no tints): the chosen row stays white with an ink edge
  // (was #FCF5EE / #FBD8B4 / #E3A35F)
  selectBg: '#FFFFFF',
  selectEdge: '#171717',
  selectChipEdge: '#171717',
} as const;

/**
 * Ruling 419: the Home banners. Each banner takes the next tone (a soft diagonal wash behind the
 * words and the product photo on its white plate) and fades into the page (`fade` = pageBg) at
 * its foot, under the white cards, as Amazon's do. Text on every tone is ink900 (13:1 or more).
 */
export const hero = {
  tones: [
    { from: '#FFF3D1', to: '#FFDF94' },
    { from: '#E6EEF5', to: '#C9DAE8' },
    { from: '#E9F4EE', to: '#CBE5D6' },
  ],
  fade: '#EAEDED',
  /** An inactive carousel dot (non-text). */
  dot: '#8D9696',
  /** The web's Previous / Next hover wash. */
  stepHover: '#0F11110F',
} as const;

/** Ruling 427: the Home banners' stages (dark only inside a banner; same as the web's). */
export const stage = {
  ink: '#FFFFFF',
  chip: '#FFFFFF',
  plate: '#FFFFFF',
  pillBg: 'rgba(255,255,255,0.18)',
  pillLine: 'rgba(255,255,255,0.35)',
  ctaLine: '#FCD200',
  dots: 'rgba(15,17,17,0.45)',
  dot: 'rgba(255,255,255,0.55)',
  dotOn: '#FFFFFF',
} as const;

/**
 * Home hero redesign (owner 11-12-2026, preview): the hero slides' grounds (a deep tone of the
 * banner's brand colour) and their words, and the soft tinted section boxes under them. Colour lives here, in the slides, the boxes and the amber buttons; the
 * page stays grey-white.
 */
export const homeHero = {
  /** A slide's ground when its banner has no brand kit (GroNext navy); `ink` deepens a brand colour. */
  ground: '#232F3E',
  ink: '#0B0F14',
  /** Words on a slide's deep brand tone (AA on every kit's deep tone: white 9:1+, soft 6.9:1+, link 5.2:1+). */
  onDeep: '#FFFFFF',
  onDeepSoft: '#D9DEE5',
  /** The small "See offer" link on the deep tone: the logo orange (AA, 5.2:1 or more on every deep tone). */
  link: '#F49A0F',
  /** Home preview: the search field's soft grey (no edge), on the white header. */
  searchField: '#F0F2F2',
  /** The white plate behind a brand logo (logos are drawn for light grounds). */
  logoPlate: '#FFFFFF',
  /** The pager: the open slide's long dot and the others. */
  dotOn: '#0F1111',
  dotOff: '#C4C9C9',
  /** The round "Show all" arrow in a section's header. */
  arrowBg: '#0F1111',
  arrowInk: '#FFFFFF',
} as const;

/** Home hero redesign (owner 11-12-2026): the phone tab bar (iOS pill, Android Material 3). */
export const tabBar = {
  /** The pill's near-white "glass" and its hairline. */
  glass: 'rgba(255,255,255,0.94)',
  /** Native feel wave 2: the fill over real blur (expo-blur, iOS store build). */
  frosted: 'rgba(255,255,255,0.55)',
  glassEdge: 'rgba(15,17,17,0.10)',
  /** The open tab's amber pill and its ink (16:1). */
  onPill: '#FDEBD3',
  onInk: '#0F1111',
  /**
   * Android's Material 3 bar (Android review 11-12-2026): a surface-container tone set apart from
   * the white cards and the grey page, and a 1 dp edge on top so content never runs into it.
   */
  material: '#F3F4F4',
  materialEdge: '#D5D9D9',
} as const;

/** Ruling 428: Home below the hero (the web's tokens of the same names). */
export const home = {
  accent: '#FFA41C',
  bad: '#B12704',
  ok: '#067D62',
  soon: '#FFA41C',
  badTint: '#FDECEA',
  iconBg: '#FFF0C7',
  icon: '#7A4E00',
  plateShadow: '#000000',
} as const;

/** The gap between white cards on the grey page (Amazon's Home and lists). */
export const cardGap = 8;

/** Radii of the account screens: badge 4, tile 10, card 12, sheet 16, search 10. */
export const r = { badge: 4, tile: 10, card: 12, sheet: 16, search: 10, pill: 999 } as const;

/** The number cards' lift on the money band (e2 on the web). */
export const lift = {
  shadowColor: '#171717',
  shadowOpacity: 0.1,
  shadowRadius: 6,
  shadowOffset: { width: 0, height: 2 },
  elevation: 3,
} as const;

/**
 * Product badges (Ruling 408): one calm fill per kind, text AA or better on its fill. None is
 * yellow or amber-bright, so a badge never reads as a button (the buttons are gold and amber).
 * Bestseller is a dark amber-brown, New a green, Back in stock a blue, Bundle a quiet grey with
 * ink text. A customer offer (a brand's, for the end customer) is a quiet grey outline chip, last
 * in the stack (review P0 point 5): red stays free for GroNext's own scheme. The same values as
 * the web's --badge-* tokens.
 */
export const badge = {
  offerBg: '#FFFFFF', // grey text 7.0:1
  offerFg: '#565959',
  offerEdge: '#D5D9D9',
  bestsellerBg: '#7A3E00', // white text 8.3:1
  bestsellerFg: '#FFFFFF',
  newBg: '#0A6B4F', // white text 6.5:1
  newFg: '#FFFFFF',
  backBg: '#1D5EA8', // white text 6.5:1
  backFg: '#FFFFFF',
  bundleBg: '#E6E9EA', // ink text 15.5:1
  bundleFg: '#0F1111',
} as const;

/**
 * Skeleton placeholders (Ruling 406): grey blocks shaped like the content while a first read
 * loads, instead of a spinner or a "Loading…" line, on the web and the phone. `fill` sits on
 * white cards and on the light grey page; it is darker than both the page grey and the #F7F7F7
 * photo boxes (owner 23-11: placeholders must not read as either). The pulse dims it to
 * `pulseMin` and back over `pulseMs`.
 * With reduced motion on (the system setting) the blocks stay still: no pulse, no shimmer.
 */
export const skeleton = {
  fill: '#DDE1E1',
  pulseMs: 1400,
  pulseMin: 0.55,
  // Owner 07-12 (the phone app only; the web keeps `fill`): `phoneFill` for the small blocks,
  // `phoneSoft` for photo slabs and the banner, a pulse that never lets a block vanish.
  phoneFill: '#D6DBDB',
  phoneSoft: '#E4E8E8',
  phonePulseMin: 0.7,
} as const;
