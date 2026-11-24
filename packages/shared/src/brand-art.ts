import type { ArtEntry } from './brand-showcase.js';

/**
 * Ruling 423: the brand art bundled with the API (apps/api/brand-art), generated from the asset
 * manifest by scripts/brand-art.mjs. Sources: docs/brand-art/SOURCES.md. The API serves only
 * the files named here.
 */

/** Kits and lines with a logo file: `logo-<key>.svg` and `logo-<key>.png`. */
export const BRAND_LOGOS: readonly string[] = [];

/** Each logo file's width / height, and whether it is drawn in white (it sits on a dark strip). */
export const LOGO_FACTS: Readonly<Record<string, { aspect: number; onDark: boolean }>> = {};

export const BRAND_ART: readonly ArtEntry[] = [];
