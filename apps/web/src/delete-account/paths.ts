/** The paths that show this public page ("/delete-account", "/delete-account/", ".html"). Kept apart from the page so the sign-in bundle need not load it. */
export function isDeleteAccountPath(pathname: string): boolean {
  return /^\/delete-account(\/|\.html)?$/.test(pathname);
}
