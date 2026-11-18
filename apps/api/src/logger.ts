import { pino, type DestinationStream, type Logger } from 'pino';

/** Keep only the last 4 digits of a mobile number. */
export function maskMobile(v: unknown): string {
  const digits = String(v).replace(/\D/g, '');
  return `******${digits.slice(-4)}`;
}

function maskTail(v: unknown): string {
  return `******${String(v).slice(-4)}`;
}

const PHONE_KEY = /^(mobile|phone|msisdn)/i;
const EMAIL_KEY = /email/i;
const SECRET_KEY = /^(otp|otpcode)$|token|secret|password|cookie|authorization/i;

/** Only plain objects and arrays are walked: Errors, requests and replies pass through untouched. */
function isPlain(v: object): boolean {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function maskDeep(value: unknown, inBody = false, depth = 0): unknown {
  if (depth > 10 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, inBody, depth + 1));
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v == null) out[k] = v;
    else if (SECRET_KEY.test(k) || (inBody && k === 'code')) out[k] = '[Redacted]';
    else if (PHONE_KEY.test(k)) out[k] = maskMobile(v);
    else if (EMAIL_KEY.test(k)) out[k] = maskTail(v);
    else out[k] = maskDeep(v, inBody || k === 'body', depth + 1);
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
        err: pino.stdSerializers.err,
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
