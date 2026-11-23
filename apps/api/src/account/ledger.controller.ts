import { UsageEvents } from '../usage/usage-events.service.js';
import { DATA_START, LedgerQuery, LedgerResponse, LedgerStatement } from '@mygronext/shared';
import { BadRequestException, Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountRepo } from './account.repo.js';
import { fileToken } from './documents.controller.js';
import { DownloadLimit } from './download-limit.js';
import { renderLedgerPdf } from './ledger-pdf.js';

/**
 * The validated `from`/`to` of a ledger request: both ISO dates, from <= to, else 400
 * bad_range. Only these two keys are read; anything else (a firm id) is ignored. A start before
 * DATA_START is 400 too (owner decision 20-11-2026: nothing earlier is shown, not even clamped).
 */
export function parseLedgerRange(raw: Record<string, unknown> | undefined): LedgerQuery {
  const r = LedgerQuery.safeParse({ from: raw?.['from'], to: raw?.['to'] });
  if (!r.success || r.data.from > r.data.to || r.data.from < DATA_START)
    throw new BadRequestException({
      code: 'bad_range',
      message: 'Choose a valid date range (from on or before to)',
    });
  return r.data;
}

/** Ledger statement: lines and running balance only, no overdue or ageing. */
@Controller('ledger')
export class LedgerController {
  constructor(
    @Inject(AccountRepo) private readonly repo: AccountRepo,
    @Inject(DownloadLimit) private readonly limit: DownloadLimit,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
  ) {}

  @Get()
  @RequirePermission('ledger.view')
  async ledger(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
  ): Promise<LedgerResponse> {
    const range = parseLedgerRange(raw);
    return this.repo.read(s, async (tx, { asOf, today }) =>
      LedgerResponse.parse({
        data: await this.repo.buildLedger(tx, s.firmId, range, today),
        asOf: asOf.toISOString(),
      }),
    );
  }

  /**
   * The same statement as GET /v1/ledger, as an A4 PDF: same snapshot read and freshness
   * check, then the download limit and the audit. Rendered after the transaction ends.
   */
  @Get('pdf')
  @RequirePermission('ledger.pdf')
  async pdf(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const range = parseLedgerRange(raw);
    const { statement, header } = await this.repo.read(s, async (tx, { asOf, today }) => {
      const st = LedgerStatement.parse(await this.repo.buildLedger(tx, s.firmId, range, today));
      const h = await this.repo.ledgerHeader(tx, s.firmId);
      await this.limit.take(s.personId, s.firmId);
      return { statement: st, header: { ...h, asOf } };
    });
    await this.limit.audit(
      s,
      'ledger.pdf',
      { from: statement.from, to: statement.to },
      String(req.id),
    );
    // Ruling 398: the download as a usage event (never awaited; no range, no figures).
    this.usage.record(s, String(req.id), { kind: 'ledger_download' });
    const bytes = await renderLedgerPdf(statement, header);
    void reply
      .header('content-type', 'application/pdf')
      .header(
        'content-disposition',
        `attachment; filename="ledger-${fileToken(header.cardCode)}-${statement.from}-${statement.to}.pdf"`,
      )
      .header('cache-control', 'no-store');
    return bytes;
  }
}
