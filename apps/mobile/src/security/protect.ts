import { useEffect } from 'react';
import { Platform } from 'react-native';
import {
  addScreenshotListener,
  allowScreenCaptureAsync,
  disableAppSwitcherProtectionAsync,
  enableAppSwitcherProtectionAsync,
  preventScreenCaptureAsync,
} from 'expo-screen-capture';
import { z } from 'zod';
import type { CaptureScreen } from '@mygronext/shared';
import { apiPost } from '../api/client';

/**
 * The screenshot block (Ruling 220) and its audit (Ruling 221).
 *
 * While a protected screen is open (Home, every Shop screen, Outstanding, Ledger, Documents and
 * Account, Ruling 233):
 * - `preventScreenCaptureAsync` sets FLAG_SECURE on Android (screenshots and recordings come out
 *   black, the recents preview is blank) and, on iOS 13+, hides the window from screenshots and
 *   recordings (best effort; Apple does not support it officially; proven only on a real iPhone);
 * - on iOS the app-switcher snapshot is blurred;
 * - a screenshot the system still reports (iOS; Android 14+) is sent to the API as an audit
 *   event with the screen's name only. The partner sees nothing: the watermark is the control.
 * Report a problem, Notifications, the upgrade screen and the sign-in stay unprotected.
 */
const KEY = 'mygronext-protected';
/** At most one report every 5 seconds from this phone (the API caps 20 an hour, too). */
const MIN_GAP_MS = 5000;
let lastReport = 0;

export const capturePlatform = (): 'android' | 'ios' | null =>
  Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : null;

/** Report one screenshot; never throws, never shows anything. */
export async function reportScreenshot(screen: CaptureScreen, now = Date.now()): Promise<boolean> {
  const platform = capturePlatform();
  if (platform === null || now - lastReport < MIN_GAP_MS) return false;
  lastReport = now;
  try {
    await apiPost('/me/screen-capture', { screen, platform }, z.unknown());
    return true;
  } catch {
    return false;
  }
}

/** For tests: forget the last report time. */
export function resetScreenshotReports(): void {
  lastReport = 0;
}

/** Protect the open screen while `screen` is set; null turns protection off. */
export function useProtectedScreen(screen: CaptureScreen | null): void {
  useEffect(() => {
    if (screen === null || capturePlatform() === null) return;
    const ios = Platform.OS === 'ios';
    void preventScreenCaptureAsync(KEY).catch(() => undefined);
    if (ios) void enableAppSwitcherProtectionAsync(0.6).catch(() => undefined);
    let sub: { remove: () => void } | null = null;
    try {
      sub = addScreenshotListener(() => void reportScreenshot(screen));
    } catch {
      sub = null; // no detection on this system; the block and the watermark still apply
    }
    return () => {
      sub?.remove();
      void allowScreenCaptureAsync(KEY).catch(() => undefined);
      if (ios) void disableAppSwitcherProtectionAsync().catch(() => undefined);
    };
  }, [screen]);
}
