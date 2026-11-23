import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUNDLED_SLIDES } from '../src/login/slides';

/** Width and height from a WebP header. */
function webpSize(b: Buffer): { width: number; height: number } {
  const kind = b.subarray(12, 16).toString('latin1');
  if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
}

describe('bundled fallback slides (Ruling 58)', () => {
  it('carry the pilot-true headlines, in order (Ruling 392)', () => {
    expect(BUNDLED_SLIDES.map((s) => s.alt)).toEqual([
      'All your brands in one place',
      'Customer offers, clear and simple',
      'Find any product in a few taps',
      'Your invoices and outstanding, anytime',
      'Your GroNext team, one call away',
    ]);
  });

  it('promise nothing the read-only pilot lacks: no ordering, cart or tracking', () => {
    for (const s of BUNDLED_SLIDES)
      expect(s.alt).not.toMatch(/order|cart|basket|track|buy|checkout|deliver|pay/i);
  });

  it('the web and the app ship the same pictures; the web adds an AVIF copy (Ruling 392)', () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const web = readFileSync(new URL(`../src/assets/slides/slide-${n}.webp`, import.meta.url));
      const app = readFileSync(
        new URL(`../../mobile/assets/slides/slide-${n}.webp`, import.meta.url),
      );
      expect(web.equals(app)).toBe(true);
      expect(web.subarray(8, 12).toString('latin1')).toBe('WEBP');
      // 1080 x 900 (VP8 / VP8L / VP8X headers), and small enough for a slow phone line.
      expect(web.length).toBeLessThan(150_000);
      expect(webpSize(web)).toEqual({ width: 1080, height: 900 });
      const avif = readFileSync(new URL(`../src/assets/slides/slide-${n}.avif`, import.meta.url));
      expect(avif.subarray(4, 12).toString('latin1')).toBe('ftypavif');
      expect(avif.length).toBeLessThan(150_000);
    }
  });
});
