import { withAndroidManifest, type ConfigPlugin } from 'expo/config-plugins';

/**
 * Ruling 462 (wide screens): the app stays resizable on Android, so split screen, pop-up view,
 * the open Fold and tablets give it their real window. Phones are unchanged: Android only
 * overrides the portrait lock on large screens (Android 16+), and the layouts follow the window.
 */
/** Every change the activity handles itself on a fold, resize or rotate. */
export const CONFIG_CHANGES = [
  'keyboard',
  'keyboardHidden',
  'orientation',
  'screenSize',
  'smallestScreenSize',
  'screenLayout',
  'uiMode',
  'density',
] as const;

/** The existing `|`-separated values kept, the missing ones added. */
export function mergeConfigChanges(current: string | undefined): string {
  const have = (current ?? '').split('|').filter((x) => x !== '');
  for (const c of CONFIG_CHANGES) if (!have.includes(c)) have.push(c);
  return have.join('|');
}

const withLargeScreens: ConfigPlugin = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:resizeableActivity'] = 'true';
      for (const a of app.activity ?? []) {
        a.$['android:resizeableActivity'] = 'true';
        // Ruling 466: a fold or unfold must not restart the activity (state would be lost)
        a.$['android:configChanges'] = mergeConfigChanges(a.$['android:configChanges']);
      }
    }
    return c;
  });

export default withLargeScreens;
