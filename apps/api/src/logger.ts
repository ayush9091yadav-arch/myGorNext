import { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type Logger } from 'pino';

/** Keep only the last 4 digits of a mobile number. */
export function maskMobile(v: unknown): string {
  const digits = String(v).replace(/\D/g, '');
  return `******${digits.slice(-4)}`;
}

function maskTail(v: unknown): string {
  return `******${String(v).slice(-4)}`;
}

const PHONE_KEY = /mobile|phone|msisdn/i;
const EMAIL_KEY = /email/i;
const SECRET_KEY = /^(otp|otpcode)$|token|secret|password|cookie|authorization/i;
const MAX_DEPTH = 8;

/** Objects we must not copy: they have their own serializers or meaning. */
function isOpaque(v: object): boolean {
  if (v instanceof Error || v instanceof Date || v instanceof IncomingMessage) return true;
  if (v instanceof ServerResponse || Buffer.isBuffer(v)) return true;
  // Fastify request / reply wrappers.
  return 'raw' in v && 'log' in v;
}

const isScalar = (v: unknown): v is string | number =>
  typeof v === 'string' || typeof v === 'number';

function maskDeep(
  value: unknown,
  inBody = false,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (isOpaque(value)) return value;
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, inBody, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v == null || typeof v === 'boolean') out[k] = v;
    else if (SECRET_KEY.test(k) || (inBody && k === 'code')) out[k] = '[Redacted]';
    else if (PHONE_KEY.test(k) && isScalar(v)) out[k] = maskMobile(v);
    else if (EMAIL_KEY.test(k) && isScalar(v)) out[k] = maskTail(v);
    else out[k] = maskDeep(v, inBody || k === 'body', depth + 1, seen);
  }
  return out;
}

export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'req.body',
  'code',
];

export function createLogger(dest?: DestinationStream, level = 'info'): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      formatters: { log: (obj) => maskDeep(obj) as Record<string, unknown> },
      serializers: {
        // Serializers run after formatters.log, so mask the Error's own properties here.
        err: (e: Error) => maskDeep(pino.stdSerializers.err(e)),
        // Method and path only: no headers, no query string, never the body.
        req: (req: { method?: string; url?: string; id?: string }) => ({
          method: req.method,
          url: req.url?.split('?')[0],
          id: req.id,
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
    },
    dest,
  );
}
