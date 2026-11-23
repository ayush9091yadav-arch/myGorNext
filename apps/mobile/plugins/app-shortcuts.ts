import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  withStringsXml,
  type ConfigPlugin,
} from 'expo/config-plugins';
import { APP_SCHEME, APP_SHORTCUTS, shortcutUrl } from '@mygronext/shared';

/**
 * App shortcuts (owner 23-11-2026): long-press the app icon for Search, Orders, Wish List and
 * Cart. No quick-actions library is in the lockfile, so `expo prebuild` writes them itself:
 *
 * - iOS: UIApplicationShortcutItems in Info.plist (SF Symbols), and SceneDelegate.swift (SDK 58
 *   runs the scene life cycle) turns a chosen item into its deep link `mygronext://<id>`: while
 *   running it opens the link (React Native's Linking `url` event); on a cold start it gives the
 *   link to JS as the `shortcutUrl` initial prop, because a `url` event sent before JS is up is
 *   lost and `Linking.getInitialURL()` does not see quick actions.
 * - Android: static shortcuts (res/xml/app_shortcuts.xml, the main activity's meta-data) whose
 *   intents carry the deep link to MainActivity (`Linking.getInitialURL()` / the `url` event).
 *
 * JS (src/shortcuts.ts) reads only those exact links and opens them after sign-in.
 */

type InfoPlistItem = {
  UIApplicationShortcutItemType: string;
  UIApplicationShortcutItemTitle: string;
  UIApplicationShortcutItemIconSymbolName: string;
  UIApplicationShortcutItemUserInfo: { url: string };
};

/** The Info.plist UIApplicationShortcutItems. */
export function iosShortcutItems(bundleId: string): InfoPlistItem[] {
  return APP_SHORTCUTS.map((s) => ({
    UIApplicationShortcutItemType: `${bundleId}.${s.id}`,
    UIApplicationShortcutItemTitle: s.title,
    UIApplicationShortcutItemIconSymbolName: s.iosSymbol,
    UIApplicationShortcutItemUserInfo: { url: shortcutUrl(s.id) },
  }));
}

const MARK = 'mygronext-app-shortcuts';
const SCENE_CLASS = /class SceneDelegate: ExpoAppSceneDelegate \{/;

const SCENE_CODE = `  // @generated begin ${MARK} (plugins/app-shortcuts.ts)
  /// The deep link of a quick action that cold-started the app (read by initialProperties).
  private var shortcutLaunchURL: String?

  override var initialProperties: [AnyHashable: Any]? {
    guard let url = shortcutLaunchURL else { return super.initialProperties }
    var props = super.initialProperties ?? [:]
    props["shortcutUrl"] = url
    return props
  }

  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    shortcutLaunchURL = connectionOptions.shortcutItem.flatMap(Self.shortcutURL(for:))?.absoluteString
    super.scene(scene, willConnectTo: session, options: connectionOptions)
  }

  override func windowScene(
    _ windowScene: UIWindowScene,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    guard let url = Self.shortcutURL(for: shortcutItem) else {
      super.windowScene(windowScene, performActionFor: shortcutItem, completionHandler: completionHandler)
      return
    }
    UIApplication.shared.open(url, options: [:]) { opened in completionHandler(opened) }
  }

  /// Only this app's own links: a quick action can open nothing else.
  private static func shortcutURL(for item: UIApplicationShortcutItem) -> URL? {
    guard let link = item.userInfo?["url"] as? String, link.hasPrefix("${APP_SCHEME}://") else {
      return nil
    }
    return URL(string: link)
  }
  // @generated end ${MARK}
`;

/** SceneDelegate.swift with the quick-action handling added (unchanged when already there). */
export function patchSceneDelegate(src: string): string {
  if (src.includes(MARK)) return src;
  const m = SCENE_CLASS.exec(src);
  if (!m) throw new Error('app-shortcuts: SceneDelegate.swift does not have the expected class');
  const at = m.index + m[0].length;
  const withClass = `${src.slice(0, at)}\n${SCENE_CODE}${src.slice(at)}`;
  return /^import UIKit$/m.test(withClass) ? withClass : `import UIKit\n${withClass}`;
}

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

/** res/xml/app_shortcuts.xml: one static shortcut per quick action. */
export function androidShortcutsXml(pkg: string): string {
  const items = APP_SHORTCUTS.map(
    (s) => `  <shortcut
    android:shortcutId="${s.id}"
    android:enabled="true"
    android:icon="@drawable/shortcut_${s.id}"
    android:shortcutShortLabel="@string/shortcut_${s.id}">
    <intent
      android:action="android.intent.action.VIEW"
      android:data="${shortcutUrl(s.id)}"
      android:targetPackage="${pkg}"
      android:targetClass="${pkg}.MainActivity" />
  </shortcut>`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="${ANDROID_NS}">
${items.join('\n')}
</shortcuts>
`;
}

const vector = (path: string) => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="${ANDROID_NS}"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
  <path android:fillColor="#171717" android:pathData="${path}" />
</vector>
`;

/** Simple 24dp vector icons (Material Icons shapes, Apache 2.0). */
export const SHORTCUT_DRAWABLES: Readonly<Record<string, string>> = {
  shortcut_search: vector(
    'M15.5,14h-0.79l-0.28,-0.27C15.41,12.59 16,11.11 16,9.5 16,5.91 13.09,3 9.5,3S3,5.91 3,9.5 5.91,16 9.5,16c1.61,0 3.09,-0.59 4.23,-1.57l0.27,0.28v0.79l5,4.99L20.49,19l-4.99,-5zM9.5,14C7.01,14 5,11.99 5,9.5S7.01,5 9.5,5 14,7.01 14,9.5 11.99,14 9.5,14z',
  ),
  shortcut_orders: vector(
    'M20,2H4C3,2 2,2.9 2,4v3.01c0,0.72 0.43,1.34 1,1.69V20c0,1.1 1.1,2 2,2h14c0.9,0 2,-0.9 2,-2V8.7c0.57,-0.35 1,-0.97 1,-1.69V4C22,2.9 21,2 20,2zM19,20H5V9h14V20zM20,7H4V4h16V7zM9,12h6v2H9z',
  ),
  shortcut_wishlist: vector(
    'M16.5,3c-1.74,0 -3.41,0.81 -4.5,2.09C10.91,3.81 9.24,3 7.5,3 4.42,3 2,5.42 2,8.5c0,3.78 3.4,6.86 8.55,11.54L12,21.35l1.45,-1.32C18.6,15.36 22,12.28 22,8.5 22,5.42 19.58,3 16.5,3zM12.1,18.55l-0.1,0.1 -0.1,-0.1C7.14,14.24 4,11.39 4,8.5 4,6.5 5.5,5 7.5,5c1.54,0 3.04,0.99 3.57,2.36h1.87C13.46,5.99 14.96,5 16.5,5c2,0 3.5,1.5 3.5,3.5 0,2.89 -3.14,5.74 -7.9,10.05z',
  ),
  shortcut_cart: vector(
    'M7,18c-1.1,0 -1.99,0.9 -1.99,2S5.9,22 7,22s2,-0.9 2,-2 -0.9,-2 -2,-2zM1,2v2h2l3.6,7.59 -1.35,2.45c-0.16,0.28 -0.25,0.61 -0.25,0.96 0,1.1 0.9,2 2,2h12v-2H7.42c-0.14,0 -0.25,-0.11 -0.25,-0.25l0.03,-0.12 0.9,-1.63h7.45c0.75,0 1.41,-0.41 1.75,-1.03l3.58,-6.49C21.25,4.82 20.85,4 20.12,4H5.21l-0.94,-2H1zM17,18c-1.1,0 -1.99,0.9 -1.99,2s0.89,2 1.99,2 2,-0.9 2,-2 -0.9,-2 -2,-2z',
  ),
};

type Manifest = AndroidConfig.Manifest.AndroidManifest;
type MetaData = {
  $: { 'android:name': string; 'android:resource'?: string; 'android:value'?: string };
};

/** The main activity's `android.app.shortcuts` meta-data (once). */
export function addShortcutsMetaData(manifest: Manifest): Manifest {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest) as ReturnType<
    typeof AndroidConfig.Manifest.getMainActivityOrThrow
  > & { 'meta-data'?: MetaData[] };
  const meta = (activity['meta-data'] ?? []).filter(
    (m) => m.$['android:name'] !== 'android.app.shortcuts',
  );
  meta.push({
    $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/app_shortcuts' },
  });
  activity['meta-data'] = meta;
  return manifest;
}

const withAppShortcuts: ConfigPlugin = (config) => {
  config = withInfoPlist(config, (c) => {
    c.modResults.UIApplicationShortcutItems = iosShortcutItems(
      c.ios?.bundleIdentifier ?? 'in.gronext.my',
    );
    return c;
  });
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const file = join(
        c.modRequest.platformProjectRoot,
        c.modRequest.projectName ?? '',
        'SceneDelegate.swift',
      );
      writeFileSync(file, patchSceneDelegate(readFileSync(file, 'utf8')));
      return c;
    },
  ]);
  config = withAndroidManifest(config, (c) => {
    c.modResults = addShortcutsMetaData(c.modResults);
    return c;
  });
  config = withStringsXml(config, (c) => {
    for (const s of APP_SHORTCUTS)
      c.modResults = AndroidConfig.Strings.setStringItem(
        [{ $: { name: `shortcut_${s.id}`, translatable: 'false' }, _: s.title }],
        c.modResults,
      );
    return c;
  });
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const res = join(c.modRequest.platformProjectRoot, 'app/src/main/res');
      mkdirSync(join(res, 'xml'), { recursive: true });
      mkdirSync(join(res, 'drawable'), { recursive: true });
      writeFileSync(
        join(res, 'xml/app_shortcuts.xml'),
        androidShortcutsXml(c.android?.package ?? 'in.gronext.my'),
      );
      for (const [name, xml] of Object.entries(SHORTCUT_DRAWABLES))
        writeFileSync(join(res, 'drawable', `${name}.xml`), xml);
      return c;
    },
  ]);
  return config;
};

export default withAppShortcuts;
