import { orderErrorText } from '@mygronext/shared';
import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import type { Infra } from '../infra.js';

/** Every ordering route answers exactly as an unknown route while ordering is off (Ruling 260). */
export function requireOrdering(cfg: AppConfig): void {
  if (!cfg.features.ordering)
    throw new NotFoundException({ code: 'not_found', message: 'Not found' });
}

const STATUS: Readonly<Record<string, HttpStatus>> = {
  cart_changed: HttpStatus.CONFLICT,
  // Review 09-12 (hunt M2): the reviewed cart was another store's (switched since).
  store_changed: HttpStatus.CONFLICT,
  order_count_limit: HttpStatus.TOO_MANY_REQUESTS,
  request_limit: HttpStatus.TOO_MANY_REQUESTS,
  order_value_limit: HttpStatus.UNPROCESSABLE_ENTITY,
  order_day_limit: HttpStatus.UNPROCESSABLE_ENTITY,
  cart_not_ready: HttpStatus.UNPROCESSABLE_ENTITY,
  cart_empty: HttpStatus.UNPROCESSABLE_ENTITY,
  // Ruling 400: Saved for later.
  saved_full: HttpStatus.UNPROCESSABLE_ENTITY,
  not_listed: HttpStatus.UNPROCESSABLE_ENTITY,
};

/** An ordering refusal: `{code, message}` with the shared words (the web and the app show them). */
export class OrderError extends HttpException {
  constructor(readonly code: string) {
    super({ code, message: orderErrorText(code) }, STATUS[code] ?? HttpStatus.BAD_REQUEST);
  }
}

export const badRequest = () => new OrderError('bad_request');

/** Ruling 265: audit.event with ids, counts and codes only (never a price, text or mobile). */
export async function audit(
  infra: Infra,
  s: SessionData,
  action: string,
  detail: Record<string, string | number | boolean>,
  req: FastifyRequest,
): Promise<void> {
  await infra.apiPool.query(
    `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [s.personId, s.firmId, action, { ...detail, sessionDeviceId: s.deviceId }, String(req.id)],
  );
}
