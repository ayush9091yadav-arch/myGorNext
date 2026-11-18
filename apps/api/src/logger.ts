import { pino, type DestinationStream, type Logger } from 'pino';

/** Keep only the last 4 digits of a mobile number. */
export function maskMobile(v: unknown): string {
  const digits = String(v).replace(/\D/g, '');
  return `******${digits.slice(-4)}`;
}

function maskDeep(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = k === 'mobile' && v != null ? maskMobile(v) : maskDeep(v, depth + 1);
  }
  return out;
}

export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'req.body',
  'otp',
  'code',
  '*.otp',
  '*.code',
  '*.*.otp',
  '*.*.code',
];

export function createLogger(dest?: DestinationStream, level = 'info'): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      formatters: { log: (obj) => maskDeep(obj) as Record<string, unknown> },
      serializers: {
        // Method and path only: no headers, no query string, never the body.
        req: (req: { method?: string; url?: string; id?: string }) => ({
          method: req.method,
          url: req.url?.split('?')[0],
          id: req.id,
        }),
      },
    },
    dest,
  );
}
