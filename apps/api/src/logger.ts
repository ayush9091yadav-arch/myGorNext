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
/** Redacted wherever they appear: any otp, session ids, PINs/passcodes, keys and signatures. */
const SECRET_KEY =
  /otp|^sid$|session_?id|passcode|(^|_)pin$|api_?key|signature|hmac|token|secret|password|cookie|authorization/i;
const CAMEL_PIN_KEY = /[a-z0-9]Pin$/;
/** Keys ending in "code" are redacted too (verification codes), except statusCode and err.code. */
const CODE_KEY = /code$/i;
const isSecretKey = (k: string, inError: boolean): boolean =>
  SECRET_KEY.test(k) ||
  CAMEL_PIN_KEY.test(k) ||
  (CODE_KEY.test(k) && k !== 'statusCode' && !(inError && k === 'code'));
/** A Postgres error's own text can quote row values, e.g. a mobile (security review 30-11). */
const ERROR_DETAIL_KEY = new Set([
  'detail',
  'where',
  'hint',
  'internalQuery',
  'query',
  'parameters',
]);
const MAX_DEPTH = 8;

type Sensitive = 'phone' | 'email' | null;

interface Walk {
  /** The object being walked is a serialized Error, whose own `code` (e.g. ECONNREFUSED) is kept. */
  inError: boolean;
  depth: number;
  seen: WeakSet<object>;
  sensitive: Sensitive;
}

const isScalar = (v: unknown): v is string | number =>
  typeof v === 'string' || typeof v === 'number';

/**
 * A real Node or Fastify request/reply, logged by Fastify under top-level `req`/`res`.
 * Those go to the whitelisting req/res serializers untouched. A Stream cannot come from
 * client JSON, so a body can never qualify.
 */
function isHttpObject(v: unknown): boolean {
  if (v instanceof IncomingMessage || v instanceof ServerResponse) return true;
  return typeof v === 'object' && v !== null && (v as { raw?: unknown }).raw instanceof Stream;
}

function walk(value: unknown, w: Walk): unknown {
  if (w.sensitive && isScalar(value))
    return w.sensitive === 'phone' ? maskMobile(value) : maskTail(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  // Never walk into sockets/streams (huge, cyclic, may hold request data).
  if (value instanceof Stream) return '[Stream]';
  if (w.depth >= MAX_DEPTH) return '[Truncated]';
  if (w.seen.has(value)) return '[Circular]';
  w.seen.add(value);
  const next = (v: unknown, over: Partial<Walk> = {}) =>
    walk(v, { ...w, depth: w.depth + 1, ...over });
  // std err serializer keeps type (class name), message, stack, code and own props.
  if (value instanceof Error) return next(pino.stdSerializers.err(value), { inError: true });
  if (Array.isArray(value)) return value.map((v) => next(v, { inError: false }));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v == null || typeof v === 'boolean') out[k] = v;
    else if (isSecretKey(k, w.inError) || (w.inError && ERROR_DETAIL_KEY.has(k)))
      out[k] = '[Redacted]';
    else if (PHONE_KEY.test(k)) out[k] = next(v, { sensitive: 'phone', inError: false });
    else if (EMAIL_KEY.test(k)) out[k] = next(v, { sensitive: 'email', inError: false });
    else out[k] = next(v, { inError: false });
  }
  return out;
}

/** Mask any value (nested objects, arrays, Errors, class instances). */
export function maskDeep(value: unknown): unknown {
  return walk(value, { inError: false, depth: 0, seen: new WeakSet(), sensitive: null });
}

/** Mask a log record or bindings object; only top-level req/res http objects pass through. */
function maskRecord(obj: Record<string, unknown>): Record<string, unknown> {
  const pass: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if ((k === 'req' || k === 'res') && isHttpObject(v)) pass[k] = v;
    else rest[k] = v;
  }
  return { ...(maskDeep(rest) as Record<string, unknown>), ...pass };
}

export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'req.body',
  'code',
];

/**
 * pino runs formatters.bindings on the root only, so child() and setBindings() mask too.
 * Overridden once on the root with `this`-based functions: children are
 * Object.create(parent), so they inherit these and pino's own logic runs on the right
 * instance (parent bindings and child options kept).
 */
type ChildFn = (this: Logger, bindings: pino.Bindings, options?: pino.ChildLoggerOptions) => Logger;

function maskBindingsAtEveryLevel(log: Logger): Logger {
  const child = log.child as unknown as ChildFn;
  const setBindings = log.setBindings;
  const maskedChild: ChildFn = function (bindings, options) {
    return child.call(this, maskRecord(bindings), options);
  };
  log.child = maskedChild as unknown as Logger['child'];
  log.setBindings = function (this: Logger, bindings: pino.Bindings) {
    setBindings.call(this, maskRecord(bindings));
  };
  return log;
}

export function createLogger(dest?: DestinationStream, level = 'info'): Logger {
  return maskBindingsAtEveryLevel(
    pino(
      {
        level,
        redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
        formatters: {
          bindings: (b) => maskRecord(b),
          log: (obj) => maskRecord(obj),
        },
        serializers: {
          // Serializers run after formatters.log / child masking: err is already a masked
          // plain object with its real `type`; mask again only if an Error slips through.
          err: (e: unknown) => (e instanceof Error ? maskDeep(e) : e),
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
