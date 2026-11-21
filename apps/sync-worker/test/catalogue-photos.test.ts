import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PhotoRejected, reencode, sniffImage } from '../src/catalogue/photos.js';

/** A JPEG with EXIF (camera make, GPS-ish comment) and an ICC profile, 2000 x 1000. */
async function jpegWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#3a7' } })
    .jpeg()
    .withMetadata({
      exif: { IFD0: { Make: 'TestCam', Model: 'Secret-Model-9', Copyright: 'Someone' } },
    })
    .toBuffer();
}

describe('catalogue photos', () => {
  it('photos are re-encoded to webp without metadata', async () => {
    const input = await jpegWithExif();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    expect(input.includes(Buffer.from('Secret-Model-9'))).toBe(true);

    const out = await reencode(input);
    expect(out.sha256).toBe(createHash('sha256').update(input).digest('hex'));
    expect([out.width, out.height]).toEqual([1200, 600]);
    for (const [buf, side] of [
      [out.full, 1200],
      [out.thumb, 400],
    ] as const) {
      const m = await sharp(buf).metadata();
      expect(m.format).toBe('webp');
      expect(Math.max(m.width, m.height)).toBe(side);
      expect(m.exif).toBeUndefined();
      expect(m.icc).toBeUndefined();
      expect(m.xmp).toBeUndefined();
      expect(buf.includes(Buffer.from('Secret-Model-9'))).toBe(false);
      expect(buf.includes(Buffer.from('TestCam'))).toBe(false);
    }
  });

  it('small photos are not enlarged; png and webp are accepted', async () => {
    const png = await sharp({
      create: { width: 300, height: 200, channels: 4, background: '#fff0' },
    })
      .png()
      .toBuffer();
    const a = await reencode(png);
    expect([a.width, a.height]).toEqual([300, 200]);
    const webp = await sharp(png).webp().toBuffer();
    expect((await reencode(webp)).width).toBe(300);
  });

  it('a non-image or oversized photo is skipped', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    await expect(reencode(svg)).rejects.toThrow(PhotoRejected);
    await expect(reencode(Buffer.from('%PDF-1.7 not a photo'))).rejects.toThrow(PhotoRejected);
    await expect(reencode(Buffer.alloc(0))).rejects.toThrow(PhotoRejected);
    // Over 10 MB, refused before any decoding.
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(10 * 1024 * 1024)]);
    await expect(reencode(big)).rejects.toMatchObject({ reason: 'too_large' });
    // A JPEG header with garbage behind it does not decode.
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]);
    await expect(reencode(broken)).rejects.toMatchObject({ reason: 'decode' });
    // A truncated real JPEG is refused too (failOn strict).
    const whole = await jpegWithExif();
    await expect(reencode(whole.subarray(0, whole.length / 2))).rejects.toMatchObject({
      reason: 'decode',
    });
  });

  it('a pixel bomb is refused', async () => {
    // 8000 x 8000 = 64 Mpx, over the 40 Mpx limit; tiny as a PNG.
    const bomb = await sharp({
      create: { width: 8000, height: 8000, channels: 3, background: '#000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(10 * 1024 * 1024);
    await expect(reencode(bomb)).rejects.toMatchObject({ reason: 'decode' });
  });

  it('sniffs only JPEG, PNG and WebP magic bytes', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffImage(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))).toBe('png');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe('webp');
    expect(sniffImage(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WAVE', 'latin1'))).toBeNull();
    expect(sniffImage(Buffer.from('<svg'))).toBeNull();
  });
});
