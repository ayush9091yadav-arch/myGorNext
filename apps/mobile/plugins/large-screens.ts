import { withAndroidManifest, type ConfigPlugin } from 'expo/config-plugins';

/**
 * Ruling 462 (wide screens): the app stays resizable on Android, so split screen, pop-up view,
 * the open Fold and tablets give it their real window. Phones are unchanged: Android only
 * overrides the portrait lock on large screens (Android 16+), and the layouts follow the window.
 */
const withLargeScreens: ConfigPlugin = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:resizeableActivity'] = 'true';
      for (const a of app.activity ?? []) a.$['android:resizeableActivity'] = 'true';
    }
    return c;
  });

export default withLargeScreens;
