import { describe, expect, it } from 'vitest';
import { DEVICE_BROWSERS, DEVICE_OSES, isDeviceLabel, plainCity } from '../src/device-label.js';

/** Security I2 and M3: what a login alert may carry in its device and city slots. */
describe('device label vocabulary', () => {
  it('every label deviceLabel() can make, and nothing else', () => {
    for (const b of DEVICE_BROWSERS) {
      expect(isDeviceLabel(b)).toBe(true);
      for (const o of DEVICE_OSES) expect(isDeviceLabel(`${b} on ${o}`)).toBe(true);
    }
    for (const o of DEVICE_OSES) expect(isDeviceLabel(`Browser on ${o}`)).toBe(true);
    expect(isDeviceLabel('Unknown device')).toBe(true);
    for (const bad of [
      'URGENT call 9000000000 to keep your account',
      'Chrome on Windows ',
      'chrome on windows',
      'Chrome on Mars',
      '',
    ])
      expect(isDeviceLabel(bad), bad).toBe(false);
  });
});

describe('plainCity', () => {
  it('letters, spaces, dots and hyphens, at most 40; else null', () => {
    expect(plainCity(' Ahmedabad ')).toBe('Ahmedabad');
    expect(plainCity('Navi Mumbai')).toBe('Navi Mumbai');
    expect(plainCity('St. Thomas Mount')).toBe('St. Thomas Mount');
    expect(plainCity('Pimpri-Chinchwad')).toBe('Pimpri-Chinchwad');
    expect(plainCity('São Paulo')).toBe('São Paulo');
    for (const bad of [
      '',
      '   ',
      'x'.repeat(41),
      'Call 9000000000',
      'a;b',
      '<b>',
      'a\nb',
      '-Surat',
      null,
      undefined,
    ])
      expect(plainCity(bad), String(bad)).toBeNull();
  });
});
