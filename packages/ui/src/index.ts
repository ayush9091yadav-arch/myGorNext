/**
 * @mygronext/ui: the design token values, one copy for web and app (Ruling 210). The app's
 * `theme.ts` re-exports this module; the web keeps them as CSS custom properties in
 * apps/web/src/styles/tokens.css, and test/tokens-drift.test.ts fails when the two differ.
 *
 * Token values mirror apps/web/src/styles/tokens.css so web and app match.
 *  Light theme (21-11-2026), white page (Ruling 387, owner 23-11-2026: "the same as Amazon,
 *  white"): a white page and a white top bar with a hairline, white cards with a line-300 border,
 *  light neutral grey (#F5F5F5) for section bands and filled tiles; amber and gold are accents
 *  only. Light mode only. */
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
  amber: '#F8A90D',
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
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surface2: '#F0F2F2',
  text: '#0F1111',
  text2: '#3D4141',
  textMuted: '#565959',
  border: '#E3E6E6',
  borderStrong: '#D5D9D9',
  inputEdge: '#888C8C',
  primary: '#FFCC00',
  primaryHover: '#F7C300',
  onPrimary: '#0F1111',
  cta: '#F8A90D',
  ctaHover: '#EE9B00',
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
  barTop: '#FFFFFF',
  barMid: '#FFFFFF',
  barEnd: '#FFFFFF',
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
 * red/green pair for owed and credit. Ruling 387: the page (`floor`) is white, `band` and `tile`
 * a light neutral grey and the lines neutral, never cream. Light mode only.
 */
export const t = {
  ink900: '#171717',
  ink700: '#3F3B35',
  ink600: '#5F5A52',
  ink500: '#888888',
  line300: '#DDDDDD',
  line200: '#EBEBEB',
  floor: '#FFFFFF',
  tile: '#F5F5F5',
  /** Ruling 407: the box behind every product photo (Amazon-style); decorative, never text-only. */
  photoBg: '#F7F7F7',
  surface: '#FFFFFF',
  band: '#F5F5F5',
  amber500: '#F8A90D',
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
} as const;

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
 * Bestseller is a dark amber-brown, Offer a deep red, New a green, Back in stock a blue,
 * Bundle a quiet grey with ink text. The same values as the web's --badge-* tokens.
 */
export const badge = {
  offerBg: '#B3123B', // white text 6.8:1
  offerFg: '#FFFFFF',
  bestsellerBg: '#7A3E00', // white text 8.3:1
  bestsellerFg: '#FFFFFF',
  newBg: '#0A6B4F', // white text 6.5:1
  newFg: '#FFFFFF',
  backBg: '#1D5EA8', // white text 6.5:1
  backFg: '#FFFFFF',
  bundleBg: '#E6E9EA', // ink text 15.5:1
  bundleFg: '#0F1111',
} as const;
