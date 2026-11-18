import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL_API: 'postgres://a@h/d',
  DATABASE_URL_AUTH: 'postgres://b@h/d',
  REDIS_URL: 'redis://h:6379',
};
const load = (PORTAL_ORIGINS: string, NODE_ENV?: string) =>
  loadConfig({ ...base, PORTAL_ORIGINS, NODE_ENV });

describe('loadConfig PORTAL_ORIGINS', () => {
  it('accepts exact https origins, with or without a port', () => {
    expect(load('https://my.gronext.in, https://x.gronext.in:8443').portalOrigins).toEqual([
      'https://my.gronext.in',
      'https://x.gronext.in:8443',
    ]);
  });

  it.each([
    'https://my.gronext.in/',
    'https://my.gronext.in/path',
    'https://my.gronext.in?x=1',
    'https://user@my.gronext.in',
    'HTTPS://MY.GRONEXT.IN',
    'my.gronext.in',
    'http://my.gronext.in',
    '*',
    'null',
  ])('rejects %s', (o) => {
    expect(() => load(o, 'production')).toThrow();
    expect(() => load(o, 'test')).toThrow();
  });

  it('allows http://localhost only in development or test', () => {
    for (const o of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
      expect(load(o, 'development').portalOrigins).toEqual([o]);
      expect(load(o, 'test').portalOrigins).toEqual([o]);
      expect(() => load(o, 'production')).toThrow();
      expect(() => load(o)).toThrow();
    }
  });

  it('rejects the list if any one origin is bad', () => {
    expect(() => load('https://my.gronext.in,http://evil.example')).toThrow();
  });
});
