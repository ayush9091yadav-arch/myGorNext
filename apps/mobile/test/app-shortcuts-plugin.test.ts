import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_SHORTCUTS } from '@mygronext/shared';
import type { ConfigContext } from 'expo/config';
import type { AndroidConfig } from 'expo/config-plugins';
import createConfig from '../app.config';
import withAppShortcuts, {
  addShortcutsMetaData,
  androidShortcutsXml,
  iosShortcutItems,
  patchSceneDelegate,
  SHORTCUT_DRAWABLES,
} from '../plugins/app-shortcuts';

// Owner 23-11-2026: the long-press quick actions (Search, Orders, Wish List, Cart), made by the
// in-repo config plugin at `expo prebuild` (no quick-actions library in the lockfile).

const PKG = 'in.gronext.my';
// The SceneDelegate.swift that expo's SDK 58 template (expo/template.tgz) generates.
const TEMPLATE_SCENE = `internal import Expo

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  // Extension point for config plugins.
}
`;

describe('iOS Info.plist', () => {
  it('lists the four quick actions with SF Symbols and the deep link', () => {
    const items = iosShortcutItems(PKG);
    expect(items).toEqual([
      {
        UIApplicationShortcutItemType: 'in.gronext.my.search',
        UIApplicationShortcutItemTitle: 'Search',
        UIApplicationShortcutItemIconSymbolName: 'magnifyingglass',
        UIApplicationShortcutItemUserInfo: { url: 'mygronext://search' },
      },
      {
        UIApplicationShortcutItemType: 'in.gronext.my.orders',
        UIApplicationShortcutItemTitle: 'Orders',
        UIApplicationShortcutItemIconSymbolName: 'shippingbox',
        UIApplicationShortcutItemUserInfo: { url: 'mygronext://orders' },
      },
      {
        UIApplicationShortcutItemType: 'in.gronext.my.wishlist',
        UIApplicationShortcutItemTitle: 'Wish List',
        UIApplicationShortcutItemIconSymbolName: 'heart',
        UIApplicationShortcutItemUserInfo: { url: 'mygronext://wishlist' },
      },
      {
        UIApplicationShortcutItemType: 'in.gronext.my.cart',
        UIApplicationShortcutItemTitle: 'Cart',
        UIApplicationShortcutItemIconSymbolName: 'cart',
        UIApplicationShortcutItemUserInfo: { url: 'mygronext://cart' },
      },
    ]);
  });
});

describe('iOS SceneDelegate', () => {
  const out = patchSceneDelegate(TEMPLATE_SCENE);

  it('hands a cold-start quick action to JS as the shortcutUrl initial prop', () => {
    expect(out).toContain('import UIKit');
    expect(out).toMatch(/override func scene\(\s*_ scene: UIScene,\s*willConnectTo session/);
    expect(out).toContain('connectionOptions.shortcutItem');
    expect(out).toMatch(/override var initialProperties: \[AnyHashable: Any\]\?/);
    expect(out).toContain('props["shortcutUrl"] = url');
  });

  it('opens the deep link for a quick action while the app runs', () => {
    expect(out).toMatch(/override func windowScene\(\s*_ windowScene: UIWindowScene,/);
    expect(out).toContain('performActionFor shortcutItem: UIApplicationShortcutItem');
    expect(out).toContain('UIApplication.shared.open(url');
    // Only its own scheme: a quick action can open nothing else.
    expect(out).toContain('hasPrefix("mygronext://")');
  });

  it('goes inside the class, once, however often prebuild runs', () => {
    expect(patchSceneDelegate(out)).toBe(out);
    expect(out.trimEnd().endsWith('}')).toBe(true);
    expect(out.indexOf('mygronext-app-shortcuts')).toBeGreaterThan(
      out.indexOf('class SceneDelegate'),
    );
    expect(out.match(/import UIKit/g)).toHaveLength(1);
  });

  it('refuses a SceneDelegate it does not recognise', () => {
    expect(() => patchSceneDelegate('class Other {}\n')).toThrow(/SceneDelegate/);
  });
});

describe('Android shortcuts', () => {
  const xml = androidShortcutsXml(PKG);

  it('one static shortcut per quick action, opening the deep link in MainActivity', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    expect(xml.match(/<shortcut\s/g)).toHaveLength(4);
    for (const s of APP_SHORTCUTS) {
      expect(xml).toContain(`android:shortcutId="${s.id}"`);
      expect(xml).toContain(`android:icon="@drawable/shortcut_${s.id}"`);
      expect(xml).toContain(`android:shortcutShortLabel="@string/shortcut_${s.id}"`);
      expect(xml).toContain(`android:data="mygronext://${s.id}"`);
    }
    expect(xml.match(/android:action="android.intent.action.VIEW"/g)).toHaveLength(4);
    expect(xml.match(/android:targetPackage="in.gronext.my"/g)).toHaveLength(4);
    expect(xml.match(/android:targetClass="in.gronext.my.MainActivity"/g)).toHaveLength(4);
  });

  it('a vector drawable for each', () => {
    expect(Object.keys(SHORTCUT_DRAWABLES).sort()).toEqual([
      'shortcut_cart',
      'shortcut_orders',
      'shortcut_search',
      'shortcut_wishlist',
    ]);
    for (const d of Object.values(SHORTCUT_DRAWABLES)) {
      expect(d).toContain('<vector');
      expect(d).toContain('android:pathData="M');
    }
  });

  it('the main activity points at the shortcuts, once', () => {
    const manifest: AndroidConfig.Manifest.AndroidManifest = {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries: [],
        application: [
          {
            $: { 'android:name': '.MainApplication' },
            activity: [
              {
                $: { 'android:name': '.MainActivity' },
                'intent-filter': [
                  {
                    action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                    category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const once = addShortcutsMetaData(structuredClone(manifest));
    const twice = addShortcutsMetaData(structuredClone(once));
    const activity = twice.manifest.application?.[0]?.activity?.[0] as Record<string, unknown>;
    const meta = activity['meta-data'];
    expect(meta).toEqual([
      { $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/app_shortcuts' } },
    ]);
  });
});

describe('app.config', () => {
  const ctx: ConfigContext = {
    projectRoot: join(import.meta.dirname, '..'),
    staticConfigPath: null,
    packageJsonPath: null,
    config: {},
  };
  const cfg = createConfig(ctx);

  it('registers the mygronext scheme and applies the plugin', () => {
    expect(cfg.scheme).toBe('mygronext');
    // The plugin's mods are on the config prebuild reads.
    const mods = (cfg as { mods?: Record<string, Record<string, unknown>> }).mods ?? {};
    expect(Object.keys(mods.ios ?? {})).toEqual(expect.arrayContaining(['infoPlist', 'dangerous']));
    expect(Object.keys(mods.android ?? {})).toEqual(
      expect.arrayContaining(['manifest', 'strings', 'dangerous']),
    );
  });

  it('the plugin keeps the rest of the config', () => {
    const out = withAppShortcuts({ name: 'x', slug: 'y', ios: { bundleIdentifier: PKG } });
    expect(out.name).toBe('x');
    expect(out.ios?.bundleIdentifier).toBe(PKG);
  });

  it('the plugin source never needs a library outside the lockfile', () => {
    const src = readFileSync(join(import.meta.dirname, '../plugins/app-shortcuts.ts'), 'utf8');
    const froms = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(
      froms.every((f) =>
        ['expo/config-plugins', '@mygronext/shared', 'node:fs', 'node:path'].includes(f!),
      ),
    ).toBe(true);
  });
});
