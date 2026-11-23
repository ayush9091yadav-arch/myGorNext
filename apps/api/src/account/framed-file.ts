import type { FastifyReply } from 'fastify';

/**
 * Ruling 401: a partner file shown ON the page (the web's file viewer frames it): `inline`, and
 * this one response may be framed by the portal's own pages only (`frame-ancestors 'self'`,
 * X-Frame-Options SAMEORIGIN) instead of helmet's `'none'`/DENY. Every other answer keeps those.
 * Only for a file the API itself checked (a letter file by its magic bytes, a SAP PDF).
 */
export function inlineFramed(reply: FastifyReply, mime: string, fileName: string): void {
  void reply
    .header('content-type', mime)
    .header('content-disposition', `inline; filename="${fileName}"`)
    .header('content-security-policy', "frame-ancestors 'self'")
    .header('x-frame-options', 'SAMEORIGIN')
    .header('cache-control', 'no-store');
}

/** `as=view` (on the page) or `as=download` (a saved file); anything else is refused. */
export function fileMode(raw: unknown, fallback: 'view' | 'download'): 'view' | 'download' | null {
  const as = raw ?? fallback;
  return as === 'view' || as === 'download' ? as : null;
}
