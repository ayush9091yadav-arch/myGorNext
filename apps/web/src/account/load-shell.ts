/**
 * The signed-in shell's script, loaded on its own (login speed, 07-12-2026). One function, so the
 * sign-in page can start the download early (while the code is on its way, 09-12-2026) and the
 * lazy Shell later gets the same module (the browser fetches it once).
 */
export const loadShell = () => import('./Shell');
