import { z } from 'zod';
import { apiPost } from '../api/client';

/**
 * Ruling 455: asks the API for `Clear-Site-Data: "cache"`, so the browser drops the pictures and
 * the web's own files it keeps for this site. A failure (no connection) is not an error: the
 * reload that follows asks the server for everything again anyway.
 */
export async function clearSiteCache(): Promise<void> {
  try {
    await apiPost('/me/clear-cache', {}, z.unknown());
  } catch {
    /* the reload still loads the page fresh */
  }
}

/** A separate function so tests can replace it (jsdom cannot reload). */
export function reloadPage(): void {
  window.location.reload();
}
