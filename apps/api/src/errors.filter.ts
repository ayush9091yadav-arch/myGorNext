import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

const BY_STATUS: Record<number, { code: string; message: string }> = {
  400: { code: 'bad_request', message: 'Bad request' },
  401: { code: 'unauthorized', message: 'Authentication required' },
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

/** Explicit {code,message} thrown by our own code as an HttpException body. */
function explicit(err: unknown): { code: string; message: string } | undefined {
  if (!(err instanceof HttpException)) return undefined;
  const r = err.getResponse();
  if (typeof r === 'object' && r !== null) {
    const { code, message } = r as { code?: unknown; message?: unknown };
    if (typeof code === 'string' && typeof message === 'string') return { code, message };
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
  const body =
    explicit(err) ??
    (status >= 500
      ? { code: 'internal_error', message: 'Internal error' }
      : (BY_STATUS[status] ?? { code: 'bad_request', message: 'Request failed' }));
  if (status >= 500 && body.code === 'internal_error')
    log.error({ err, requestId: String(req.id) }, 'unhandled error');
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
