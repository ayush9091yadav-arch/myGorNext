import { type TextStyle, type ViewStyle } from 'react-native';
import { cardShadow, fontFamily, r, t, TARGET } from '../theme';

/**
 * The app's layout system (redesign 09-12-2026): one type scale, one spacing scale and one card,
 * built only from the shared tokens in @mygronext/ui (no new colour lives here). Screens take
 * their text styles, gutters and card box from this file, so every page reads as one product:
 * a grey-white page, white cards with one radius and one soft shadow, yellow main buttons.
 * See docs/design-tokens.md ("The app's type scale, spacing and card").
 */

/** Ten sizes, nothing under 12 pt. Line heights are fixed with each size. */
export const type = {
  /** A tab's own page title ("Shopping Cart", "Shop") and big greetings. */
  display: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  /** A pushed page's title in the page head. */
  title: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  /** A card's or section's heading. */
  section: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 24, color: t.ink900 },
  /** A row's main line, a small heading inside a card. */
  heading: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  /** Running text. */
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
  bodyStrong: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 21, color: t.ink900 },
  /** Labels on chips and small buttons. */
  label: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20, color: t.ink900 },
  /** A row's second line: dates, counts, a model number. */
  meta: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  /** The smallest text: a badge, a foot note. Never smaller. */
  caption: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  /** A money figure that leads its card. */
  figure: {
    fontFamily: fontFamily.bold,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 20, color: t.link },
} as const satisfies Record<string, TextStyle>;

/**
 * The 4 pt grid. `page` is a card's side margin and `gutter` its inner side padding: together
 * 16 pt, so everything inside a card stays on the 16 pt page gutter (Ruling 511) and every width
 * worked out from "the window less 32" still holds.
 */
export const sp = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, gutter: 10, page: 6 } as const;

/**
 * The card: a white box on the grey page, inset from the screen edge, one radius, one shadow.
 * `card` is the box only; `cardPad` adds the usual inner padding.
 */
export const card: ViewStyle = {
  marginHorizontal: sp.page,
  borderRadius: r.card,
  backgroundColor: t.cardBg,
  ...cardShadow,
};
export const cardPad: ViewStyle = {
  paddingHorizontal: sp.gutter,
  paddingTop: sp.lg,
  paddingBottom: sp.lg,
};

/** A hairline between rows inside a card. */
export const hairline: ViewStyle = { borderTopWidth: 1, borderTopColor: t.line200 };

/** A row a finger taps: never under the 44 pt target. */
export const tapRow: ViewStyle = { minHeight: TARGET + 4, justifyContent: 'center' };

/**
 * Ruling 553 (Emil Kowalski: feedback on press-in, on everything a finger can tap): a control
 * with no pressed look of its own dims a little while it is held. Instant, no motion (it is done
 * tens of times a day), and gone when the finger lifts. Buttons and cards keep their own
 * `PressScale` sink and pressed colours.
 */
// native feel (owner 11-12-2026): on Android the Material ripple (ui/Press.tsx) is the feedback,
// so nothing dims there; iOS and the web build keep the UIKit-style dim
// owner 12-12-2026: no grey press tint (a dimmed white card showed the grey page through it)
export const pressedFx: ViewStyle = {};

/**
 * Native feel (owner 11-12-2026): the largest system text size a fixed-height control follows.
 * Body text grows freely with the phone's text size; a tab label or a count in a 18 pt badge
 * stops at `tight`, a button, chip, price or search field at `ui`, so nothing is cut or overlaps.
 */
export const TEXT_CAP = { tight: 1.2, ui: 1.5 } as const;
