/** The paths that show this public page ("/terms", "/terms/", "/terms.html"). Kept apart from the page so the sign-in bundle need not load it. */
export function isTermsPath(pathname: string): boolean {
  return /^\/terms(\/|\.html)?$/.test(pathname);
}
