import { IncomingMessage, ServerResponse } from 'node:http';
import { Stream } from 'node:stream';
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

/** Node http objects (and Fastify wrappers around them) have their own serializers. */
function isHttpObject(v: object): boolean {
  if (v instanceof IncomingMessage || v instanceof ServerResponse) return true;
  // Wrapper whose `raw` is a real stream: client JSON can never produce one.
  return (v as { raw?: unknown }).raw instanceof Stream;
}

const isScalar = (v: unknown): v is string | number =>
  typeof v === 'string' || typeof v === 'number';

type Sensitive = 'phone' | 'email' | null;

function maskLeaf(v: string | number, kind: Exclude<Sensitive, null>): string {
  return kind === 'phone' ? maskMobile(v) : maskTail(v);
}

function maskDeep(
  value: unknown,
  inBody = false,
  depth = 0,
  seen = new WeakSet<object>(),
  sensitive: Sensitive = null,
): unknown {
  if (sensitive && isScalar(value)) return maskLeaf(value, sensitive);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value) || isHttpObject(value)) return value;
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Error) {
    return maskDeep(pino.stdSerializers.err(value), inBody, depth + 1, seen, sensitive);
  }
  if (Array.isArray(value)) {
    return value.map((v) => maskDeep(v, inBody, depth + 1, seen, sensitive));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v == null || typeof v === 'boolean') out[k] = v;
    else if (SECRET_KEY.test(k) || (inBody && k === 'code')) out[k] = '[Redacted]';
    else if (PHONE_KEY.test(k)) out[k] = maskDeep(v, inBody, depth + 1, seen, 'phone');
    else if (EMAIL_KEY.test(k)) out[k] = maskDeep(v, inBody, depth + 1, seen, 'email');
    else out[k] = maskDeep(v, inBody || k === 'body', depth + 1, seen, sensitive);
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

/** pino applies formatters.bindings to the root logger only, so mask child bindings here. */
function maskChildBindings(log: Logger): Logger {
  const child = log.child.bind(log) as Logger['child'];
  log.child = ((bindings: pino.Bindings, options?: pino.ChildLoggerOptions) =>
    maskChildBindings(
      child(maskDeep(bindings) as pino.Bindings, options),
    )) as unknown as Logger['child'];
  return log;
}

export function createLogger(dest?: DestinationStream, level = 'info'): Logger {
  return maskChildBindings(
    pino(
      {
        level,
        redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
        formatters: {
          bindings: (b) => maskDeep(b) as Record<string, unknown>,
          log: (obj) => maskDeep(obj) as Record<string, unknown>,
        },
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
    ),
  );
}
