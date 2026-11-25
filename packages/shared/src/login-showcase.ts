/**
 * Ruling 434 (owner 25-11-2026, decided by Fable for the owner): the sign-in's number step shows
 * one still product scene (official brand renders only: hero-art SOURCES.md), a headline, three
 * value lines and the brands GroNext distributes, A to Z. No slider and no call to the public
 * slides endpoint from the sign-in (the endpoint stays for Home and for older installed apps).
 * Only facts: nothing here may claim numbers, ratings or partners that are not true.
 */
export const LOGIN_HEADLINE = 'Your GroNext business, in one place';

/** Real facts about myGroNext, in this order. */
export const LOGIN_VALUES = [
  'Order 24×7 from the live GroNext catalogue',
  'Track deliveries, outstanding and documents',
  'All your firms on one number',
] as const;

/** Brands on myGroNext, neutral A to Z (case-insensitive), as plain text (no logo artwork). */
export const LOGIN_BRANDS = [
  'ASUS',
  'Bosch',
  'BPL',
  'Dell',
  'HP',
  'Midea',
  'MSI',
  'Toshiba',
] as const;

/** The scene's alt text: what the picture shows. */
export const LOGIN_SCENE_ALT = 'A Toshiba refrigerator, a Dell laptop and a Bosch washing machine';

/** The scene picture's size in pixels (one WebP shared by the web and the app). */
export const LOGIN_SCENE_SIZE = { width: 1400, height: 620 } as const;
