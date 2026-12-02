import { DATA_START, DeliveriesQuery, DeliveriesResponse, istToday } from '@mygronext/shared';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Query,
} from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG } from '../infra.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountRepo } from './account.repo.js';

/** The longest period one request may ask for. */
export const DELIVERIES_MAX_DAYS = 366;

const badRange = (message: string) => new BadRequestException({ code: 'bad_range', message });
const dayNo = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/**
 * The validated period (Ruling 92): only `from` and `to` are read; `to` is clamped to IST
 * today; `from` must be on or after DATA_START and the period at most 366 days.
 */
export function parseDeliveriesQuery(
  raw: Record<string, unknown> | undefined,
  today: string,
): { from: string; to: string } {
  const pick: Record<string, unknown> = {};
  for (const k of ['from', 'to'] as const) if (raw?.[k] !== undefined) pick[k] = raw[k];
  const r = DeliveriesQuery.safeParse(pick);
  if (!r.success)
    throw new BadRequestException({ code: 'bad_query', message: 'Invalid deliveries period' });
  const from = r.data.from;
  const to = r.data.to > today ? today : r.data.to;
  if (from > to) throw badRange('Choose a valid date range (from on or before to)');
  if (from < DATA_START) throw badRange('Choose a period from 1-Apr-2026');
  if (dayNo(to) - dayNo(from) + 1 > DELIVERIES_MAX_DAYS)
    throw badRange('Choose a period of at most one year');
  return { from, to };
}

/**
 * Deliveries (Rulings 92-94): what has already happened to each invoice. Off unless
 * DELIVERIES_ENABLED (refused in the read-only pilot): then 404 not_found before any read.
 */
@Controller('deliveries')
export class DeliveriesController {
  constructor(
    @Inject(AccountRepo) private readonly repo: AccountRepo,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @RequirePermission('deliveries.view')
  async list(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
  ): Promise<DeliveriesResponse> {
    if (!this.cfg.features.deliveries)
      throw new NotFoundException({ code: 'not_found', message: 'Not found' });
    const range = parseDeliveriesQuery(raw, istToday(new Date(this.clock.now())));
    return this.repo.read(s, async (tx, { asOf, today }) =>
      DeliveriesResponse.parse({
        data: { items: await this.repo.deliveries(tx, s.firmId, range, today) },
        asOf: asOf.toISOString(),
      }),
    );
  }
}
