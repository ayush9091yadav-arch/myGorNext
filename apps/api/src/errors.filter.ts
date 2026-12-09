import { ApiErrorBody } from '@mygronext/shared';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

const BY_STATUS: Record<number, { code: string; message: string }> = {
  400: { code: 'bad_request', message: 'Bad request' },
  // Deep review L3: the code every client already treats as "signed out" (the guard's own).
  401: { code: 'unauthenticated', message: 'Authentication required' },
  403: { code: 'forbidden', message: 'Forbidden' },
  404: { code: 'not_found', message: 'Not found' },
  405: { code: 'method_not_allowed', message: 'Method not allowed' },
  413: { code: 'payload_too_large', message: 'Payload too large' },
  415: { code: 'unsupported_media_type', message: 'Unsupported media type' },
  429: { code: 'rate_limited', message: 'Too many requests' },
};

function statusOf(err: unknown): number {
  if (err instanceof HttpException) return err.getStatus();
  const s = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === 'number' && s >= 400 && s <= 599 ? s : 500;
}

const Details = ApiErrorBody.shape.error.shape.details;
type Details = NonNullable<ApiErrorBody['error']['details']>;

/**
 * Explicit {code,message} thrown by our own code as an HttpException body, with optional
 * `details` passed on only if it matches the shared contract (anything else is dropped).
 */
function explicit(err: unknown): { code: string; message: string; details?: Details } | undefined {
  if (!(err instanceof HttpException)) return undefined;
  const r = err.getResponse();
  if (typeof r === 'object' && r !== null) {
    const { code, message, details } = r as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    if (typeof code !== 'string' || typeof message !== 'string') return undefined;
    const d = Details.safeParse(details);
    return d.success && d.data !== undefined
      ? { code, message, details: d.data }
      : { code, message };
  }
  return undefined;
}

export function sendError(
  err: unknown,
  req: FastifyRequest,
  reply: FastifyReply,
  log: Logger,
): void {
  const status = statusOf(err);
  // An explicit {code,message} is our own text, safe for any status; everything else is generic.
  const body: { code: string; message: string; details?: Details } =
    explicit(err) ??
    (status >= 500
      ? { code: 'internal_error', message: 'Internal error' }
      : (BY_STATUS[status] ?? { code: 'bad_request', message: 'Request failed' }));
  if (status >= 500 && body.code === 'internal_error')
    log.error({ err, requestId: String(req.id) }, 'unhandled error');
  const retry = body.details?.retryAfterSeconds;
  if ((status === 429 || status === 503) && retry !== undefined)
    void reply.header('retry-after', String(retry));
  void reply
    .code(status)
    .header('cache-control', 'no-store')
    .header('x-request-id', String(req.id))
    .header('content-type', 'application/json; charset=utf-8')
    .send({ error: { ...body, requestId: String(req.id) } });
}

@Catch()
export class ErrorsFilter implements ExceptionFilter {
  constructor(private readonly log: Logger) {}

  catch(err: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    sendError(err, http.getRequest<FastifyRequest>(), http.getResponse<FastifyReply>(), this.log);
  }
}
