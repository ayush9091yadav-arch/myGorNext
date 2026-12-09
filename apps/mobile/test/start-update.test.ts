import { describe, expect, it } from 'vitest';
import { startUpdate, type UpdatesApi } from '../src/security/start-update';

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

describe('start-up update (Ruling 542)', () => {
  it('a newer update that arrives in time: the app restarts into it', async () => {
    const a = api();
    expect(await startUpdate(a, 1000)).toBe('reloading');
    expect(a.calls).toEqual(['check', 'fetch', 'reload']);
  });

  it('no newer update: carry on, no restart', async () => {
    const a = api({ checkForUpdateAsync: async () => ({ isAvailable: false }) });
    expect(await startUpdate(a, 1000)).toBe('go');
    expect(a.calls).toEqual([]);
  });

  it('updates off (development, web): carry on without asking', async () => {
    const a = api({ isEnabled: false });
    expect(await startUpdate(a, 1000)).toBe('go');
    expect(a.calls).toEqual([]);
  });

  it('a slow download: carry on after the wait, never restart under the person', async () => {
    const a = api({ fetchUpdateAsync: () => new Promise(() => undefined) });
    expect(await startUpdate(a, 20)).toBe('go');
    expect(a.calls).not.toContain('reload');
  });

  it('a failed check or a failed restart: carry on', async () => {
    expect(
      await startUpdate(api({ checkForUpdateAsync: () => Promise.reject(new Error('net')) }), 1000),
    ).toBe('go');
    expect(
      await startUpdate(api({ reloadAsync: () => Promise.reject(new Error('x')) }), 1000),
    ).toBe('go');
  });
});
