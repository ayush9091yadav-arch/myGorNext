import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OFFLINE_MAX_AGE_MS } from '@mygronext/shared';
import {
  CONNECT_TO_CONTINUE,
  FOREGROUND_RECHECK_MS,
  offlineExpired,
  recheckDue,
} from '../src/offline/freshness';

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const H = 3_600_000;

describe('block gaps: foreground re-check (08-12-2026)', () => {
  it('asks /me again after 5 minutes without contact, not before', () => {
    const now = 10_000_000;
    expect(FOREGROUND_RECHECK_MS).toBe(5 * 60_000);
    expect(recheckDue(now - 4 * 60_000, now)).toBe(false);
    expect(recheckDue(now - 5 * 60_000, now)).toBe(true);
    expect(recheckDue(null, now)).toBe(true);
  });

  it('the session re-reads /me when the app becomes active and a 401 wipes the phone', () => {
    const s = src('session.tsx');
    expect(s).toMatch(
      /recheckDue\(queryCache\.lastContactAt\(\), Date\.now\(\)\)\) void reload\(\)/,
    );
    // Ruling 543: a 401 that says "replaced by a store switch" is not a sign-out; any other is.
    expect(s).toMatch(
      /err\.status === 401\) \{\s*if \(err\.code !== SESSION_ROTATED && unsureSwitch\(\) === null\) signedOut\(\);/,
    );
    expect(s).toMatch(/queryCache\.markContact\(\)/);
  });
});

describe('block gaps: 48-hour offline limit (08-12-2026)', () => {
  it('is 48 hours, shortened from 7 days', () => {
    expect(OFFLINE_MAX_AGE_MS).toBe(48 * H);
  });

  it('copies open under 48 h since the last contact and not after', () => {
    const now = 1_000 * H;
    expect(offlineExpired(now - 47 * H, now)).toBe(false);
    expect(offlineExpired(now - 48 * H, now)).toBe(false);
    expect(offlineExpired(now - 49 * H, now)).toBe(true);
    expect(offlineExpired(null, now)).toBe(true);
  });

  it('offline with no usable copy shows the connect screen, with no data', () => {
    // H2 (UX review 09-12-2026): the neutral words
    expect(CONNECT_TO_CONTINUE).toBe(
      'myGroNext can’t be reached right now. Check your internet, or try again in a minute.',
    );
    const s = src('session.tsx');
    expect(s).toMatch(/status: 'needs_online'/);
    const app = src('App.tsx');
    expect(app).toMatch(/state\.status === 'needs_online'/);
    expect(app).toMatch(/CONNECT_TO_CONTINUE/);
  });

  it('PDFs stay uncached offline (cleared at every start)', () => {
    expect(src('session.tsx')).toMatch(/clearPdfs\(\); \/\/ anything an earlier run left behind/);
  });
});
