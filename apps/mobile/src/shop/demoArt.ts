import { useEffect, useState } from 'react';
import { artTopic } from '../amazon';

/**
 * Owner 27-11-2026 (local demo only): brand lifestyle pictures for the store's hero and category
 * banners, read from `<EXPO_PUBLIC_DEMO_ART_BASE>/manifest.json` when that variable is set at
 * build time (it is never set for a store build). The manifest is
 * `{ "<brand slug>": [{ "file": "hp-hero.jpg", "topic": "hero" | "laptop" | …, "focus"? }] }`.
 * Anything missing, malformed or failing gives no picture, and the store keeps its own
 * product-photo composition: nothing may break or look broken without it.
 */

export interface DemoArtEntry {
  file: string;
  topic: string;
  focus?: 'left' | 'right' | 'center';
}
export type DemoArtManifest = Readonly<Record<string, readonly DemoArtEntry[]>>;

const FILE = /^[A-Za-z0-9._-]{1,120}$/;
const TOPIC = /^[a-z0-9-]{1,60}$/;

/** The manifest checked entry by entry; anything that is not one keeps out (null: none at all). */
export function parseManifest(raw: unknown): DemoArtManifest | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, DemoArtEntry[]> = {};
  for (const [brand, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!TOPIC.test(brand) || !Array.isArray(list)) continue;
    const ok: DemoArtEntry[] = [];
    for (const e of list) {
      if (e === null || typeof e !== 'object') continue;
      const { file, topic, focus } = e as Record<string, unknown>;
      if (typeof file !== 'string' || !FILE.test(file) || file.includes('..')) continue;
      if (typeof topic !== 'string' || !TOPIC.test(topic)) continue;
      ok.push({
        file,
        topic,
        ...(focus === 'left' || focus === 'right' || focus === 'center' ? { focus } : {}),
      });
    }
    if (ok.length > 0) out[brand] = ok;
  }
  return out;
}

/** The art topics a group name may use: its own alias first (as the web's), then its name. */
export function artTopics(group: string): string[] {
  const g = group.trim().toLowerCase();
  const alias = /\b(led )?tvs?\b/.test(g)
    ? 'tv'
    : /\b(instant|storage|water) heaters?\b/.test(g)
      ? 'water-heater'
      : /\bmonitors?\b/.test(g)
        ? 'monitor'
        : /\bair conditioners?\b|^acs?$/.test(g)
          ? 'ac'
          : /\b(air )?coolers?\b/.test(g)
            ? 'cooler'
            : null;
  const own = artTopic(group);
  return alias !== null && alias !== own ? [alias, own] : [own];
}

/** The picture's address for a brand and topic, or null. */
export function artUrl(
  base: string | null | undefined,
  m: DemoArtManifest | null,
  brand: string,
  topics: readonly string[],
): { uri: string; focus: DemoArtEntry['focus'] } | null {
  if (!base || !m) return null;
  const list = m[brand];
  if (!list) return null;
  for (const topic of topics) {
    const e = list.find((x) => x.topic === topic);
    if (e) return { uri: `${base.replace(/\/+$/, '')}/${e.file}`, focus: e.focus };
  }
  return null;
}

/** The base address (unset in production: no request is ever made). */
export const demoArtBase = (): string | null => {
  // dot access: Expo inlines EXPO_PUBLIC_ variables only when written this way
  const v = process.env.EXPO_PUBLIC_DEMO_ART_BASE;
  return typeof v === 'string' && /^https?:\/\//.test(v.trim()) ? v.trim() : null;
};

let pending: Promise<DemoArtManifest | null> | null = null;

/** Read the manifest once per app run; null on any failure (an HTML page, a 404, a timeout). */
export function loadManifest(
  base: string | null = demoArtBase(),
  get: typeof fetch = fetch,
): Promise<DemoArtManifest | null> {
  if (base === null) return Promise.resolve(null);
  if (pending === null)
    pending = get(`${base.replace(/\/+$/, '')}/manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: unknown) => parseManifest(j))
      .catch(() => null);
  return pending;
}

/** Tests: forget the read manifest. */
export const resetManifest = (): void => {
  pending = null;
};

/** The manifest and its base, or nulls (no variable, still loading, or failed). */
export function useDemoArt(): { base: string | null; m: DemoArtManifest | null } {
  const base = demoArtBase();
  const [m, setM] = useState<DemoArtManifest | null>(null);
  useEffect(() => {
    if (base === null) return;
    let live = true;
    void loadManifest(base).then((x) => live && setM(x));
    return () => {
      live = false;
    };
  }, [base]);
  return { base, m };
}
