/**
 * Local development only (`vite` dev server; never used by a build). The API's cookies are
 * `__Host-` (Secure), which Chromium does not keep on http://localhost, so a local web sign-in
 * runs the dev server on https with a self-signed certificate: set DEV_TLS_CERT and DEV_TLS_KEY to
 * the PEM files (README "Local login") and add https://localhost:5173 to the API's
 * PORTAL_ORIGINS. Without them the dev server stays on plain http.
 */
export function devTls(
  env: Record<string, string | undefined>,
  read: (path: string) => Buffer,
): { cert: Buffer; key: Buffer } | undefined {
  const cert = env['DEV_TLS_CERT'] ?? '';
  const key = env['DEV_TLS_KEY'] ?? '';
  if (cert === '' && key === '') return undefined;
  if (key === '')
    throw new Error('DEV_TLS_CERT is set but DEV_TLS_KEY is not; set both or neither.');
  if (cert === '')
    throw new Error('DEV_TLS_KEY is set but DEV_TLS_CERT is not; set both or neither.');
  return { cert: read(cert), key: read(key) };
}
