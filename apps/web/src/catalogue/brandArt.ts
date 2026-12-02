import { useEffect, useState } from 'react';

/**
 * Amazon-v2 (owner 27-11): brand lifestyle pictures for the local demo only. The pictures are
 * third-party (the brands' own sites and Amazon.in brand stores, listed in the report's
 * SOURCES.md) and are never committed: the demo serves them from `public/demo-brand/` (kept out
 * of git). A build without the folder gets no manifest, and every store falls back to its real
 * catalogue photos. Replace with licensed or brand-supplied pictures before go-live.
 */
export const ART_BASE = '/demo-brand/';

export interface ArtEntry {
  file: string;
  topic: string;
  focus?: 'left' | 'right' | 'center';
  /** The picture's size (a very wide strip is no banner tile). */
  w?: number;
  h?: number;
  /** Owner 27-11: a product cut-out on white (a type tile only, shown whole; never a banner). */
  cutout?: boolean;
}
type Manifest = Readonly<Record<string, readonly ArtEntry[]>>;

let cached: Promise<Manifest> | null = null;
function loadManifest(): Promise<Manifest> {
  // the unit tests run without the demo's pictures (and without a network)
  if (import.meta.env.MODE === 'test') return Promise.resolve({});
  cached ??= fetch(`${ART_BASE}manifest.json`, { credentials: 'omit' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : {}))
    .then((m: unknown) => (m && typeof m === 'object' ? (m as Manifest) : {}))
    .catch(() => ({}));
  return cached;
}

/** The topic word a group or range is filed under ("Instant Heater" -> "water-heater"). */
export function artTopic(name: string): string {
  const s = name.toLowerCase();
  if (/monitor/.test(s)) return 'monitor';
  if (/\btv\b/.test(s)) return 'tv';
  if (/heater|geyser/.test(s)) return 'water-heater';
  if (/all-in-one|\baio\b/.test(s)) return 'aio';
  if (/gaming|omen|victus|rog|tuf|predator|legion|katana|cyborg/.test(s)) return 'gaming';
  if (/laptop/.test(s)) return 'laptop';
  if (/tablet/.test(s)) return 'tablet';
  if (/refrigerator|fridge/.test(s)) return 'refrigerator';
  if (/washing/.test(s)) return 'washing-machine';
  if (/cooler/.test(s)) return 'cooler';
  if (/^ac$|air condition/.test(s)) return 'ac';
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** The brand's pictures by topic ("hero", "laptop" …); empty when the demo has none. */
export function useBrandArt(slug: string): ReadonlyMap<string, ArtEntry & { src: string }> {
  const [art, setArt] = useState<ReadonlyMap<string, ArtEntry & { src: string }>>(new Map());
  useEffect(() => {
    let live = true;
    void loadManifest().then((m) => {
      if (!live) return;
      const list = Array.isArray(m[slug]) ? m[slug] : [];
      setArt(
        new Map(
          list
            .filter((e) => typeof e.file === 'string' && /^[a-z0-9-]+\.jpg$/.test(e.file))
            .map((e) => [e.topic, { ...e, src: `${ART_BASE}${e.file}` }]),
        ),
      );
    });
    return () => {
      live = false;
    };
  }, [slug]);
  return art;
}

/**
 * Owner 27-11 ("looks empty"): every brand's pictures (a category page picks one per type, a
 * different brand for each where it can). Empty when the demo has none.
 */
export function useArtManifest(): Readonly<
  Record<string, readonly (ArtEntry & { src: string })[]>
> {
  const [all, setAll] = useState<Readonly<Record<string, readonly (ArtEntry & { src: string })[]>>>(
    {},
  );
  useEffect(() => {
    let live = true;
    void loadManifest().then((m) => {
      if (!live) return;
      const out: Record<string, (ArtEntry & { src: string })[]> = {};
      for (const [slug, list] of Object.entries(m))
        if (Array.isArray(list))
          out[slug] = list
            .filter((e) => typeof e.file === 'string' && /^[a-z0-9-]+\.jpg$/.test(e.file))
            .map((e) => ({ ...e, src: `${ART_BASE}${e.file}` }));
      setAll(out);
    });
    return () => {
      live = false;
    };
  }, []);
  return all;
}
