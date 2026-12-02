import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOGIN_SCENE_SIZE } from '@mygronext/shared';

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

describe('Ruling 434: the sign-in scene', () => {
  it('the web and the app ship the same still WebP, of the shared size, small for a slow line', () => {
    const web = readFileSync(new URL('../src/assets/login/scene.webp', import.meta.url));
    const app = readFileSync(new URL('../../mobile/assets/login/scene.webp', import.meta.url));
    expect(web.equals(app)).toBe(true);
    expect(web.subarray(8, 12).toString('latin1')).toBe('WEBP');
    expect(webpSize(web)).toEqual(LOGIN_SCENE_SIZE);
    expect(web.length).toBeLessThan(60_000);
  });

  it('the old slide pictures are gone from the sign-in', () => {
    const page = readFileSync(new URL('../src/login/LoginPage.tsx', import.meta.url), 'utf8');
    expect(page).not.toMatch(/slides|Hero/);
  });
});
