import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyUpdate,
  fetchNewer,
  mayApplyNow,
  type UpdatesApi,
} from '../src/security/start-update';

function api(over: Partial<UpdatesApi> = {}): UpdatesApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    isEnabled: true,
    checkForUpdateAsync: async () => (calls.push('check'), { isAvailable: true }),
    fetchUpdateAsync: async () => (calls.push('fetch'), { isNew: true }),
    reloadAsync: async () => void calls.push('reload'),
    ...over,
  };
}

describe('updates without waiting (Ruling 542, amended 09-12-2026)', () => {
  it('a newer update downloads in the background and is reported ready, never applied by the download itself', async () => {
    const a = api();
    expect(await fetchNewer(a)).toBe(true);
    expect(a.calls).toEqual(['check', 'fetch']);
  });

  it('nothing newer, updates off, or a failed check: not ready', async () => {
    expect(
      await fetchNewer(api({ checkForUpdateAsync: async () => ({ isAvailable: false }) })),
    ).toBe(false);
    expect(await fetchNewer(api({ isEnabled: false }))).toBe(false);
    expect(
      await fetchNewer(api({ checkForUpdateAsync: () => Promise.reject(new Error('net')) })),
    ).toBe(false);
  });

  it('applied only when nothing is lost: on the start-up screen, right after sign-in, or on coming back', () => {
    expect(mayApplyNow('booting')).toBe(true);
    expect(mayApplyNow('just_signed_in')).toBe(true);
    expect(mayApplyNow('came_back')).toBe(true);
    expect(mayApplyNow('in_use')).toBe(false);
    expect(mayApplyNow('signing_in')).toBe(false); // the code they were sent would be lost
  });

  it('a failed restart never throws', async () => {
    await expect(
      applyUpdate(api({ reloadAsync: () => Promise.reject(new Error('x')) })),
    ).resolves.toBeUndefined();
  });

  it('the start-up screen never waits for the update check', () => {
    const app = readFileSync(join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
    expect(app).not.toMatch(/updateChecked/);
    expect(app).toMatch(/void fetchNewer\(\)/);
  });
});

describe('coming back only restarts after a real absence (deep review F6)', () => {
  it('a short trip out (share sheet, PDF, dialer, Settings) never restarts; 5 minutes or more may', async () => {
    const { returnMoment, AWAY_MIN_MS } = await import('../src/security/start-update');
    expect(mayApplyNow(returnMoment(30_000, false))).toBe(false);
    expect(mayApplyNow(returnMoment(AWAY_MIN_MS - 1, false))).toBe(false);
    expect(mayApplyNow(returnMoment(AWAY_MIN_MS, false))).toBe(true);
    expect(mayApplyNow(returnMoment(AWAY_MIN_MS * 10, true))).toBe(false);
  });
  it('the order review screen holds off a restart while it is open', async () => {
    const { holdOrdering, orderingBusy } = await import('../src/ordering/busy');
    expect(orderingBusy()).toBe(false);
    const a = holdOrdering();
    const b = holdOrdering();
    a();
    a();
    expect(orderingBusy()).toBe(true);
    b();
    expect(orderingBusy()).toBe(false);
    const app = readFileSync(join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
    expect(app).toMatch(/orderingBusy\(\) \? 'in_use'/);
    const review = readFileSync(
      join(__dirname, '..', 'src', 'ordering', 'ReviewScreen.tsx'),
      'utf8',
    );
    expect(review).toMatch(/useEffect\(\(\) => holdOrdering\(\), \[\]\)/);
  });
});
