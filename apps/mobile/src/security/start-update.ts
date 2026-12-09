import * as Updates from 'expo-updates';

/**
 * Owner 09-12-2026 (Ruling 542): the app uses the newest update on the open that finds it, not one
 * open later. While the start-up screen shows, the app asks the update server once; when a newer
 * update downloads within START_UPDATE_WAIT_MS it restarts into it at once (nothing is on screen
 * yet, so nothing is lost). A slow or failed check just goes on with the running version, and the
 * normal background download still applies it on the next open. A fresh install from the store
 * thereby gets the notification ask and every fix on its first sign-in.
 *
 * Only expo-updates JS that every build already has: an over-the-air update can carry this.
 */
export const START_UPDATE_WAIT_MS = 4000;

export interface UpdatesApi {
  isEnabled: boolean;
  checkForUpdateAsync(): Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync(): Promise<{ isNew: boolean }>;
  reloadAsync(): Promise<void>;
}

/** 'reloading' when the app restarts into a newer update; 'go' to carry on. Never throws. */
export async function startUpdate(
  api: UpdatesApi = Updates as unknown as UpdatesApi,
  waitMs: number = START_UPDATE_WAIT_MS,
): Promise<'reloading' | 'go'> {
  if (!api.isEnabled) return 'go';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'go'>((resolve) => {
    timer = setTimeout(() => resolve('go'), waitMs);
  });
  const run = (async (): Promise<'reloading' | 'go'> => {
    try {
      if (!(await api.checkForUpdateAsync()).isAvailable) return 'go';
      if (!(await api.fetchUpdateAsync()).isNew) return 'go';
      return 'reloading';
    } catch {
      return 'go';
    }
  })();
  const got = await Promise.race([run, timeout]);
  if (timer !== undefined) clearTimeout(timer);
  if (got !== 'reloading') return 'go';
  try {
    await api.reloadAsync();
    return 'reloading';
  } catch {
    return 'go';
  }
}
