import { describe, expect, it } from 'vitest';
import {
  APP_VERSION_HEADER,
  ScreenCaptureBody,
  appVersionBelow,
  parseAppVersion,
} from '../src/index.js';

describe('app version (Ruling 225)', () => {
  it('reads plain x.y.z only', () => {
    expect(parseAppVersion('1.2.3')).toEqual([1, 2, 3]);
    for (const bad of ['1.2', '01.2.3', '1.2.3-beta', ' 1.2.3', 'v1.2.3', 1, undefined, '1.2.3.4'])
      expect(parseAppVersion(bad)).toBeNull();
  });
  it('compares numerically and fails closed', () => {
    expect(appVersionBelow('0.1.0', '0.1.0')).toBe(false);
    expect(appVersionBelow('0.9.9', '0.10.0')).toBe(true);
    expect(appVersionBelow('1.0.0', '0.10.0')).toBe(false);
    expect(appVersionBelow('0.1.1', '0.1.2')).toBe(true);
    expect(appVersionBelow(undefined, '0.1.0')).toBe(true);
    expect(appVersionBelow('garbage', '0.0.0')).toBe(true);
    expect(() => appVersionBelow('1.0.0', 'x')).toThrow();
  });
  it('the header name is lower-case for Fastify', () => {
    expect(APP_VERSION_HEADER).toBe(APP_VERSION_HEADER.toLowerCase());
  });
});

describe('screen capture body (Ruling 221)', () => {
  it('takes a fixed screen and platform only', () => {
    expect(ScreenCaptureBody.safeParse({ screen: 'ledger', platform: 'ios' }).success).toBe(true);
    // Ruling 233: Account shows figures, so it is on the list; Report a problem is not.
    expect(ScreenCaptureBody.safeParse({ screen: 'account', platform: 'android' }).success).toBe(
      true,
    );
    expect(ScreenCaptureBody.safeParse({ screen: 'report', platform: 'ios' }).success).toBe(false);
    expect(
      ScreenCaptureBody.safeParse({ screen: 'ledger', platform: 'ios', note: 'x' }).success,
    ).toBe(false);
  });
});
