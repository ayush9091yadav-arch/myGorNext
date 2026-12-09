import * as Updates from 'expo-updates';

/**
 * Owner 09-12-2026 (Ruling 542, amended the same day: "a user will not wait"): the app never waits
 * for an update. It opens at once, downloads a newer update in the background, and restarts into
 * it at the first moment that loses nothing:
 * - still on the start-up screen (nothing shown yet);
 * - right after a sign-in (the new session is saved; the first Home is then the new code, so a
 *   fresh install gets the notification ask and every fix on its first sign-in);
 * - when the person comes back to the app after leaving it, while signed in.
 * Never in the middle of signing in (the code they were sent would be lost). A failed check
 * changes nothing; the normal background download still applies it on the next open.
 *
 * Only expo-updates JS that every build already has: an over-the-air update can carry this.
 */
export interface UpdatesApi {
  isEnabled: boolean;
  checkForUpdateAsync(): Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync(): Promise<{ isNew: boolean }>;
  reloadAsync(): Promise<void>;
}

const real = Updates as unknown as UpdatesApi;

/** True when a newer update is downloaded and waiting. Never throws. */
export async function fetchNewer(api: UpdatesApi = real): Promise<boolean> {
  if (!api.isEnabled) return false;
  try {
    if (!(await api.checkForUpdateAsync()).isAvailable) return false;
    return (await api.fetchUpdateAsync()).isNew;
  } catch {
    return false;
  }
}

export type UpdateMoment = 'booting' | 'just_signed_in' | 'came_back' | 'in_use' | 'signing_in';

/** Whether a waiting update may be applied now (see above). */
export function mayApplyNow(moment: UpdateMoment): boolean {
  return moment === 'booting' || moment === 'just_signed_in' || moment === 'came_back';
}

/** Restart into the waiting update. Never throws. */
export async function applyUpdate(api: UpdatesApi = real): Promise<void> {
  try {
    await api.reloadAsync();
  } catch {
    // stays on the running version; the next open uses the new one
  }
}
