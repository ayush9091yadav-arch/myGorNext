import * as http from 'node:http';
import * as https from 'node:https';

/**
 * Sign-in speed (09-12-2026): a small fetch for one outside service that keeps its TLS connection
 * open between calls. Node's built-in fetch closes an idle connection after about 4 s, and a code
 * request comes minutes or hours after the last one, so every Turnstile check paid a new TCP and
 * TLS handshake to Cloudflare from the R440 (measured 0.26 to 0.74 s, against 0.02 to 0.10 s on
 * an open connection). `warm()` (called on a timer) keeps the connection open.
 *
 * Only what the Turnstile verifier uses: a request with a method, a body and a signal, answered
 * as a standard Response. A request that fails before any answer, on a connection that was
 * reused, is sent once more on a new connection (the server may have closed the idle one just as
 * it was picked); siteverify is safe to repeat (idempotency_key).
 */
export interface KeepAliveFetch {
  fetch: typeof fetch;
  /** One cheap request (GET warmPath, answer ignored) to open, or keep open, the connection. Never throws. */
  warm(): Promise<void>;
  /** Closes the connections (shutdown, tests). */
  close(): void;
}

const MAX_BODY = 64 * 1024;

export function keepAliveFetch(
  origin: string,
  opts: { idleMs?: number; warmPath?: string } = {},
): KeepAliveFetch {
  const base = new URL(origin);
  // http: only for the tests' local server; the verifier passes an https origin.
  if (base.protocol !== 'https:' && base.protocol !== 'http:')
    throw new Error('keepAliveFetch: http(s) only');
  const lib = base.protocol === 'https:' ? https : http;
  // One socket is enough (a few code requests a minute at most); idle ones close after idleMs.
  const agent = new lib.Agent({
    keepAlive: true,
    maxSockets: 4,
    maxFreeSockets: 1,
    timeout: opts.idleMs ?? 150_000,
  });

  const once = (url: URL, init: RequestInit | undefined): Promise<Response> =>
    new Promise((resolve, reject) => {
      const signal = init?.signal ?? undefined;
      if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
      const body = init?.body === undefined || init.body === null ? undefined : String(init.body);
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
      if (body !== undefined && init?.body instanceof URLSearchParams)
        headers['content-type'] ??= 'application/x-www-form-urlencoded;charset=UTF-8';
      const req = lib.request(
        url,
        { method: init?.method ?? 'GET', headers, agent, ...(signal && { signal }) },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > MAX_BODY) return req.destroy(new Error('answer too large'));
            chunks.push(c);
          });
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            if (status < 200 || status > 599) return reject(new Error('unexpected status'));
            // Response refuses a body for these statuses.
            const empty = [204, 205, 304].includes(status);
            resolve(new Response(empty ? null : Buffer.concat(chunks), { status }));
          });
          res.on('error', reject);
        },
      );
      req.on('error', (err) => {
        (err as { reused?: boolean }).reused = req.reusedSocket;
        reject(err);
      });
      req.end(body);
    });

  const doFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== base.origin) throw new Error('keepAliveFetch: other origin');
    try {
      return await once(url, init);
    } catch (err) {
      const reused = (err as { reused?: boolean }).reused === true;
      if (!reused || init?.signal?.aborted) throw err;
      return await once(url, init);
    }
  }) as typeof fetch;

  return {
    fetch: doFetch,
    async warm() {
      try {
        const r = await doFetch(base.origin + (opts.warmPath ?? '/'), {
          method: 'GET',
          signal: AbortSignal.timeout(5_000),
        });
        void r.body?.cancel();
      } catch {
        // a failed warm-up only means the next request opens its own connection
      }
    },
    close() {
      agent.destroy();
    },
  };
}
