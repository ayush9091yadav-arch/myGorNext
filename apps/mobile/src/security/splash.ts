import * as SplashScreen from 'expo-splash-screen';

/**
 * The native start-up screen (the "my" mark on white, app.config.ts) stays up until the app has
 * something to show: the fonts are loaded and the saved session is read. Then the first real
 * screen appears in one step, with no blank frame and no flash of the JS BootScreen.
 *
 * It can never hang: SPLASH_MAX_MS after start it is taken down whatever happened, and the
 * BootScreen (the same mark, same place, with its spinner) carries on from there. Every call
 * is safe on a binary without the native module (1.0.1) and on the web: it does nothing there.
 */
export const SPLASH_MAX_MS = 4_000;

let released = false;

/** Take the native start-up screen down (once; later calls do nothing). Never throws. */
export function releaseSplash(): void {
  if (released) return;
  released = true;
  try {
    SplashScreen.hide();
  } catch {
    // no native splash to hide
  }
}

/** Call once, before the first render: keep the native screen up, with the safety timer. */
export function holdSplash(): void {
  try {
    void SplashScreen.preventAutoHideAsync().catch(() => undefined);
  } catch {
    // an older binary: the system hides its own launch screen as before
  }
  setTimeout(releaseSplash, SPLASH_MAX_MS);
}
