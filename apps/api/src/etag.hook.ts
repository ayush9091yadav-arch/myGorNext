import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Ruling 396: conditional GET for the read-only JSON reads the apps cache. The router's own
 * route (never the raw path) picks the reads; each gets an ETag and a 304 on a matching
 * If-None-Match.
 *
 * - Catalogue, offers and notifications: `private, no-cache`. A browser may keep them and must
 *   ask again every time; a shared proxy may not keep them.
 * - Money reads (outstanding, summary, documents, home credit): `no-store` (as before) with
 *   the ETag. The apps send If-None-Match from their own cache, so nothing is lost, and no
 *   browser or phone HTTP cache writes a statement to disk in plain text.
 *
 * The ETag hashes the person, the firm and the role with the body, so one firm's (or one
 * role's) ETag never matches another's reply, even when the bytes are the same.
 */
export const ETAG_ROUTES: Readonly<Record<string, 'revalidate' | 'money'>> = {
  '/v1/catalogue/home': 'revalidate',
  // Ruling 406: per person (the tag hashes the person).
  '/v1/catalogue/home/recent': 'revalidate',
  // Ruling 419: the Home banners and "Offers for you".
  '/v1/catalogue/home/hero': 'revalidate',
  '/v1/catalogue/searches': 'revalidate',
  '/v1/catalogue/products': 'revalidate',
  '/v1/catalogue/products/:id': 'revalidate',
  '/v1/catalogue/offers': 'revalidate',
  '/v1/catalogue/offers/:id': 'revalidate',
  // Ruling 401: the letters list (per person: the unread dots).
  '/v1/letters': 'revalidate',
  '/v1/notifications': 'revalidate',
  // Ruling 411: the announcement bar (per person: the ETag carries who asks).
  '/v1/announcements/current': 'revalidate',
  '/v1/account/outstanding': 'money',
  '/v1/account/summary': 'money',
  '/v1/home/credit': 'money',
  '/v1/documents': 'money',
  '/v1/documents/summary': 'money',
  '/v1/documents/:id': 'money',
};

const CACHE_CONTROL = {
  revalidate: 'private, no-cache',
  money: 'no-store',
} as const;

/** `W/"<hash>"` over who asks (person, firm, role) and the exact body. */
export function etagOf(
  who: { personId: string; firmId: string; role: string },
  body: string | Buffer,
): string {
  const h = createHash('sha256')
    .update(`${who.personId}\n${who.firmId}\n${who.role}\n`)
    .update(body)
    .digest('base64url')
    .slice(0, 32);
  return `W/"${h}"`;
}

/** If-None-Match holds this ETag (weak comparison, a list or `*`). */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (typeof header !== 'string') return false;
  const want = etag.replace(/^W\//, '');
  return header
    .split(',')
    .map((s) => s.trim())
    .some((t) => t === '*' || t.replace(/^W\//, '') === want);
}

async function onSend(
  req: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): Promise<unknown> {
  if (req.method !== 'GET' || reply.statusCode !== 200) return payload;
  const kind = req.routeOptions.url === undefined ? undefined : ETAG_ROUTES[req.routeOptions.url];
  const s = req.session;
  if (kind === undefined || s === undefined) return payload;
  if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload;
  const etag = etagOf(s, payload);
  void reply.header('etag', etag).header('cache-control', CACHE_CONTROL[kind]);
  if (!etagMatches(req.headers['if-none-match'], etag)) return payload;
  void reply.code(304).removeHeader('content-type').removeHeader('content-length');
  return '';
}

/** Register after the security hooks (they set `no-store`, which this replaces on the reads). */
export function registerEtagHook(fastify: FastifyInstance): void {
  fastify.addHook('onSend', onSend);
}
