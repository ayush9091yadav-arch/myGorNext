import { describe, expect, it } from 'vitest';
import { devTls } from '../dev-server';

/**
 * Task 16 Step 1: Chromium does not keep the API's `__Host-` cookies (Secure) on
 * http://localhost, so a local web sign-in needs the dev server on https. The certificate is a
 * local self-signed one, given by path (README "Local login").
 */
describe('dev server https (local login)', () => {
  const read = (p: string) => Buffer.from(`pem:${p}`);

  it('plain http when no certificate is given', () => {
    expect(devTls({}, read)).toBeUndefined();
    expect(devTls({ DEV_TLS_CERT: '', DEV_TLS_KEY: '' }, read)).toBeUndefined();
  });

  it('https with the given certificate and key', () => {
    expect(devTls({ DEV_TLS_CERT: '/c.pem', DEV_TLS_KEY: '/k.pem' }, read)).toEqual({
      cert: Buffer.from('pem:/c.pem'),
      key: Buffer.from('pem:/k.pem'),
    });
  });

  it('only one of the two is a mistake, said plainly', () => {
    expect(() => devTls({ DEV_TLS_CERT: '/c.pem' }, read)).toThrow(/DEV_TLS_KEY/);
    expect(() => devTls({ DEV_TLS_KEY: '/k.pem' }, read)).toThrow(/DEV_TLS_CERT/);
  });
});
