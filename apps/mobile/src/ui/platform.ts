import { Platform } from 'react-native';
import type { IconName } from '../account/icons';

/**
 * Native feel (owner 11-12-2026): the few things drawn per platform. Android follows Material
 * (an arrow back, the three-dot share, a top app bar); iOS (and the app's web build) follows the
 * HIG (a "‹ Title" chevron back, the box-and-arrow share, a centred title).
 */
export const isAndroid = (os: string = Platform.OS): boolean => os === 'android';

/** The back glyph: Android's arrow, iOS's chevron. */
export const backIcon = (os: string = Platform.OS): IconName =>
  isAndroid(os) ? 'arrow-back' : 'back';

/** The share glyph: Android's three joined dots, iOS's box with the arrow up. */
export const shareIcon = (os: string = Platform.OS): IconName =>
  isAndroid(os) ? 'share-android' : 'share';

/** The iOS back's words: the previous screen's title when it is short, else "Back" (HIG). */
export function backWords(label: string): string {
  return label.length > 12 ? 'Back' : label;
}
