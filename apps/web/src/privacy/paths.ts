/** The paths that show this public page ("/privacy", "/privacy/", "/privacy.html"). Kept apart from the page so the sign-in bundle need not load it. */
export function isPrivacyPath(pathname: string): boolean {
  return /^\/privacy(\/|\.html)?$/.test(pathname);
}
