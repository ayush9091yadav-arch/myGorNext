import { describe, expect, it } from 'vitest';
import { isDeviceLabel } from '@mygronext/shared';
import {
  browserFamily,
  city,
  clientIp,
  country,
  deviceLabel,
  ipKeys,
  trustedPeerFrom,
  parseCidr,
  sessionKindFor,
} from '../src/auth/request-context.js';
import { UA } from './helpers/ua.js';

const req = (headers: Record<string, string | string[] | undefined>, ip = '10.9.8.7') => ({
  headers,
  ip,
});

describe('request context', () => {
  it('ipKeys groups IPv6 by /64 and /48, IPv4 by address and /24, mapped IPv4 as IPv4', () => {
    expect(ipKeys('203.0.113.45')).toEqual({ ipKey: '203.0.113.45', netKey: '203.0.113.0/24' });
    expect(ipKeys('::ffff:203.0.113.45')).toEqual({
      ipKey: '203.0.113.45',
      netKey: '203.0.113.0/24',
    });
    expect(ipKeys('::FFFF:cb00:712d')).toEqual({
      ipKey: '203.0.113.45',
      netKey: '203.0.113.0/24',
    });
    expect(ipKeys('2001:DB8:1:2:3:4:5:6')).toEqual({
      ipKey: '2001:db8:1:2::/64',
      netKey: '2001:db8:1::/48',
    });
    // two hosts in one /64 share both keys; another /64 in the same /48 shares only netKey
    const a = ipKeys('2001:db8:1:2::1');
    const b = ipKeys('2001:0db8:0001:0002:ffff:ffff:ffff:ffff');
    const c = ipKeys('2001:db8:1:3::1');
    expect(a).toEqual(b);
    expect(c.ipKey).not.toBe(a.ipKey);
    expect(c.netKey).toBe(a.netKey);
    expect(ipKeys('2001:db8::1')).toEqual({ ipKey: '2001:db8::/64', netKey: '2001:db8::/48' });
    expect(ipKeys('fe80::1%eth0')).toEqual({ ipKey: 'fe80::/64', netKey: 'fe80::/48' });
    expect(ipKeys('::1')).toEqual({ ipKey: '::/64', netKey: '::/48' });
    // canonical form compresses the longest zero run, leftmost on a tie (RFC 5952)
    expect(ipKeys('2001:0:0:1::').ipKey).toBe('2001:0:0:1::/64');
    expect(ipKeys('2001:0:1:0::').netKey).toBe('2001:0:1::/48');
  });

  it('a proxy header from an untrusted TCP peer is ignored (client IP, country, city)', () => {
    const h = { 'cf-connecting-ip': '198.51.100.7', 'cf-ipcountry': 'IN', 'cf-ipcity': 'Surat' };
    // the default list: loopback + RFC 1918 + IPv6 loopback/ULA
    for (const peer of [
      '127.0.0.1',
      '10.1.2.3',
      '172.30.0.5',
      '192.168.1.9',
      '::1',
      'fd12::1',
      '::ffff:172.30.0.5',
    ])
      expect(clientIp(req(h, peer), 'cf-connecting-ip'), peer).toBe('198.51.100.7');
    for (const peer of ['203.0.113.9', '172.32.0.1', '11.0.0.1', '2001:db8::1', 'fe80::1'])
      expect(clientIp(req(h, peer), 'cf-connecting-ip'), peer).toBe(peer);
    expect(country(req(h, '203.0.113.9'), 'cf-ipcountry')).toBeNull();
    expect(city(req(h, '203.0.113.9'), 'cf-ipcity')).toBeNull();
    expect(country(req(h, '172.30.0.5'), 'cf-ipcountry')).toBe('IN');
    expect(city(req(h, '172.30.0.5'), 'cf-ipcity')).toBe('Surat');
  });

  it('a configured proxy list replaces the default', () => {
    const only = trustedPeerFrom(['203.0.113.0/24', '2001:db8::/32', '198.18.0.1']);
    const h = { 'cf-connecting-ip': '198.51.100.7' };
    expect(clientIp(req(h, '203.0.113.9'), 'cf-connecting-ip', only)).toBe('198.51.100.7');
    expect(clientIp(req(h, '2001:db8::5'), 'cf-connecting-ip', only)).toBe('198.51.100.7');
    expect(clientIp(req(h, '198.18.0.1'), 'cf-connecting-ip', only)).toBe('198.51.100.7');
    expect(clientIp(req(h, '10.0.0.1'), 'cf-connecting-ip', only)).toBe('10.0.0.1');
    expect(parseCidr('10.0.0.0/33')).toBeNull();
    expect(parseCidr('nonsense')).toBeNull();
    expect(parseCidr('10.0.0.0/8/1')).toBeNull();
    expect(parseCidr('fc00::/7')).not.toBeNull();
  });

  it('clientIp reads the trusted header only when configured, else the socket address', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '198.51.100.7' }), 'cf-connecting-ip')).toBe(
      '198.51.100.7',
    );
    expect(clientIp(req({ 'cf-connecting-ip': '198.51.100.7' }), undefined)).toBe('10.9.8.7');
    expect(clientIp(req({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }), 'x-forwarded-for')).toBe(
      '198.51.100.7',
    );
    expect(clientIp(req({ 'cf-connecting-ip': 'not-an-ip' }), 'cf-connecting-ip')).toBe('10.9.8.7');
    expect(clientIp(req({}), 'cf-connecting-ip')).toBe('10.9.8.7');
  });

  it.each([
    [UA.chrome130, 'chrome'],
    [UA.chromeAndroid, 'chrome'],
    [UA.chromeIos, 'chrome'],
    [UA.edge, 'edge'],
    [UA.firefox, 'firefox'],
    [UA.firefoxIos, 'firefox'],
    [UA.safariMac, 'safari'],
    [UA.safariIphone, 'safari'],
    [UA.samsung, 'samsung'],
    [UA.opera, 'opera'],
    ['curl/8.5.0', 'other'],
    [undefined, 'other'],
    ['', 'other'],
  ] as const)('browserFamily(%s) = %s', (ua, family) => {
    expect(browserFamily(ua)).toBe(family);
  });

  it('every label is in the shared vocabulary the worker checks (security I2)', () => {
    for (const ua of [
      ...Object.values(UA),
      undefined,
      '',
      'curl/8.0',
      'Mozilla/5.0 (X11; Linux x86_64)',
    ])
      expect(isDeviceLabel(deviceLabel(ua)), String(ua)).toBe(true);
  });

  it('deviceLabel names the browser and the OS', () => {
    expect(deviceLabel(UA.chrome130)).toBe('Chrome on Windows');
    expect(deviceLabel(UA.chromeAndroid)).toBe('Chrome on Android');
    expect(deviceLabel(UA.safariIphone)).toBe('Safari on iPhone');
    expect(deviceLabel(UA.safariMac)).toBe('Safari on macOS');
    expect(deviceLabel(UA.samsung)).toBe('Samsung Internet on Android');
    expect(deviceLabel(UA.edge)).toBe('Edge on Windows');
    expect(deviceLabel(UA.firefox)).toBe('Firefox on Windows');
    expect(deviceLabel(UA.opera)).toBe('Opera on Windows');
    expect(deviceLabel(UA.chromeLinux)).toBe('Chrome on Linux');
    expect(deviceLabel(UA.chromeOs)).toBe('Chrome on ChromeOS');
    expect(deviceLabel('curl/8.5.0')).toBe('Unknown device');
    expect(deviceLabel(undefined)).toBe('Unknown device');
  });

  it('sessionKindFor: bearer or a mobile UA is phone, else pc', () => {
    expect(sessionKindFor(UA.chrome130, 'bearer')).toBe('phone');
    expect(sessionKindFor(undefined, 'bearer')).toBe('phone');
    expect(sessionKindFor(UA.chromeAndroid, 'cookie')).toBe('phone');
    expect(sessionKindFor(UA.safariIphone, 'cookie')).toBe('phone');
    expect(sessionKindFor(UA.samsung, 'cookie')).toBe('phone');
    expect(sessionKindFor(UA.chrome130, 'cookie')).toBe('pc');
    expect(sessionKindFor(UA.safariMac, 'cookie')).toBe('pc');
    expect(sessionKindFor(undefined, 'cookie')).toBe('pc');
  });

  it('country: two upper-case letters from the configured header, else null', () => {
    expect(country(req({ 'cf-ipcountry': 'IN' }), 'cf-ipcountry')).toBe('IN');
    expect(country(req({ 'cf-ipcountry': ' in ' }), 'cf-ipcountry')).toBe('IN');
    expect(country(req({ 'cf-ipcountry': 'XX1' }), 'cf-ipcountry')).toBeNull();
    expect(country(req({}), 'cf-ipcountry')).toBeNull();
    expect(country(req({ 'cf-ipcountry': 'IN' }), undefined)).toBeNull();
    expect(country(req({ 'cf-ipcountry': ['IN', 'US'] }), 'cf-ipcountry')).toBeNull();
  });

  it('city (security M3): plain letters, spaces, dots and hyphens, at most 40, else null', () => {
    expect(city(req({ 'cf-ipcity': ' Ahmedabad ' }), 'cf-ipcity')).toBe('Ahmedabad');
    expect(city(req({ 'cf-ipcity': 'Pimpri-Chinchwad' }), 'cf-ipcity')).toBe('Pimpri-Chinchwad');
    expect(city(req({ 'cf-ipcity': '' }), 'cf-ipcity')).toBeNull();
    expect(city(req({ 'cf-ipcity': 'Surat' }), undefined)).toBeNull();
    for (const bad of [
      'a\u0000b',
      'x'.repeat(41),
      'Call 9000000000 now',
      'Surat; urgent',
      '<b>Surat</b>',
    ])
      expect(city(req({ 'cf-ipcity': bad }), 'cf-ipcity'), bad).toBeNull();
  });
});
