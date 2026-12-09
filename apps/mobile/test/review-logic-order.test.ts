/**
 * Deep review 09-12-2026 (logic): order submit, OTA restart, the encrypted copy, units typing.
 * Each `it` FAILS on 781c6ce1 and proves one finding of
 * reports/2026-12-09-deep-review-logic/README.md.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { QueryCache, persistableOffline } from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({ ...rnMock() }));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status = 0,
    ) {
      super(code);
      this.name = 'ApiError';
    }
  }
  return { ApiError };
});

const client = await import('../src/api/client');
const api = await import('../src/ordering/api');
const model = await import('../src/ordering/model');
const vault = await import('../src/offline/vault');
const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

describe('F5 an order placed whose answer is lost (or unreadable) is shown as failed', () => {
  it('a 201 the app cannot read does not tell the partner to try again', () => {
    // POST /orders committed the order and emptied the cart; the body failed the schema
    // (an older OTA against a newer API) -> ApiError('bad_response', 201).
    const words = api.errorText(new client.ApiError('bad_response', 201));
    expect(words).not.toBe('That did not go through. Try again.');
  });

  it('after a failed submit the screen checks Your orders before asking to send again', () => {
    const s = src('ordering/ReviewScreen.tsx');
    const submit = s.slice(s.indexOf('const submit = async'), s.indexOf('const onSend = async'));
    const failed = submit.slice(submit.indexOf('catch (err)'));
    // The retry path re-reviews (POST /orders/review) and the server, whose cart is now empty,
    // answers cart_empty: "Your cart is empty." The orders list is never re-read on failure,
    // so the placed order is not shown either. The catch must invalidate /orders (and say
    // "check Your orders") for network / 5xx / bad_response.
    expect(failed).toMatch(/invalidate|orders/);
  });
});

describe('F6 an OTA restart fires on every return from another app (share sheet, PDF viewer, dialer, Settings)', () => {
  // Fixed by fix/ota-restart-only-after-away (ae2182a4, Ruling 542 amended): the check reads the
  // time away (returnMoment) and holds while an ordering screen is busy. Updated to that code.
  it("'came_back' needs a real absence, not any background flip", () => {
    const app = src('App.tsx');
    const at = app.indexOf('let awaySince');
    const block = app.slice(at, at + 420);
    expect(block).toContain('returnMoment(awayMs');
    expect(block).toContain('orderingBusy()');
    // On Android, the share sheet (PDF / explainer card), a PDF viewer, "Call GroNext" (dialer)
    // or "Open Settings" (push ask) puts the app in 'background'; coming back restarts into a
    // waiting update and loses the screen the partner was on, typed remarks / pickup collector
    // details (memory-only delivery draft) and the answer of a submit in flight. The
    // check must require a minimum time away (and no busy screen).
    expect(block).toMatch(/Date\.now\(\)|awayAt|MIN_AWAY/);
  });
});

describe('F7 a write in flight survives "Clear cache" (same session) and brings old copies back', () => {
  it('clear() during a save leaves nothing readable', async () => {
    const st = { file: null as Uint8Array | null, key: null as string | null };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((ok) => (release = ok));
    let n = 1;
    const v = vault.createVault({
      file: {
        read: async () => st.file,
        write: async (b) => {
          st.file = b.slice();
        },
        remove: async () => {
          st.file = null;
        },
      },
      key: {
        get: async () => st.key,
        set: async (h) => {
          st.key = h;
        },
        clear: async () => {
          st.key = null;
        },
      },
      // The bearer read is the first await of save(); hold it so clear() runs meanwhile.
      session: async () => {
        await gate;
        return 'sid-A';
      },
      random: (k) => Uint8Array.from({ length: k }, () => (n = (n * 31 + 7) % 251)),
    });
    const cache = new QueryCache({ storage: v, persist: persistableOffline, saveDelayMs: 10 });
    cache.set('/account/outstanding', { data: { data: { old: true }, asOf: 'x' } });
    cache.markContact();
    const saving = cache.flush();
    const clearing = cache.clear(); // Ruling 455: admin "clear every partner's cache"
    release();
    await Promise.all([saving, clearing]);
    // The same session opens the file at the next start: the cleared copies must be gone.
    const fresh = new QueryCache({ storage: v, persist: persistableOffline });
    expect(await fresh.hydrate()).toBe(false);
  });
});

describe('F8 typing a decimal in the units box multiplies the units', () => {
  it('"2.5" is not 25 units', () => {
    expect(model.typedUnits('2.5', 1)).not.toBe(25);
  });
});

describe('F9 long lists are drawn in full (no virtualised list anywhere)', () => {
  it('Documents (Load more grows without limit) uses a virtualised list', () => {
    expect(src('account/DocumentsScreen.tsx')).toMatch(/FlatList|FlashList|SectionList/);
  });
});
