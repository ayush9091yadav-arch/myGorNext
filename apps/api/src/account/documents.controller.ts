import { UsageEvents } from '../usage/usage-events.service.js';
import {
  can,
  DocumentDetailResponse,
  DocumentsQuery,
  DocumentsResponse,
  DocumentsSummaryQuery,
  DocumentsSummaryResponse,
  isoDate,
} from '@mygronext/shared';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { CONFIG } from '../infra.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountRepo, type DocumentsFilter } from './account.repo.js';
import { DownloadLimit } from './download-limit.js';
import { fileMode, inlineFramed } from './framed-file.js';

/** `n` is a document number: the same alphabet as numbers, so no NUL or control character. */
const Cursor = z.strictObject({
  d: isoDate,
  n: z.string().regex(/^[0-9A-Za-z/_-]{1,40}$/),
  id: z.uuid(),
});
type Cursor = z.infer<typeof Cursor>;

const encodeCursor = (c: Cursor): string =>
  Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');

function decodeCursor(raw: string): Cursor {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('not base64url');
    return Cursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new BadRequestException({ code: 'bad_cursor', message: 'Invalid page cursor' });
  }
}

/**
 * The validated documents filter. Only the known keys are read, so a firm id or other extra
 * key is ignored; a repeated or malformed value is 400 bad_query, from > to 400 bad_range.
 */
export function parseDocumentsQuery(raw: Record<string, unknown> | undefined): DocumentsFilter {
  const pick: Record<string, unknown> = {};
  for (const k of ['type', 'from', 'to', 'q', 'status', 'cursor'] as const)
    if (raw?.[k] !== undefined) pick[k] = raw[k];
  const r = DocumentsQuery.safeParse(pick);
  if (!r.success)
    throw new BadRequestException({ code: 'bad_query', message: 'Invalid documents filter' });
  const { type, from, to, q, status, cursor } = r.data;
  if (from !== undefined && to !== undefined && from > to)
    throw new BadRequestException({
      code: 'bad_range',
      message: 'Choose a valid date range (from on or before to)',
    });
  return {
    type,
    from,
    to,
    q,
    status,
    after: cursor === undefined ? undefined : decodeCursor(cursor),
  };
}

/** The summary's period: both dates required, only those keys read; from > to is 400 bad_range. */
export function parseSummaryQuery(raw: Record<string, unknown> | undefined): {
  from: string;
  to: string;
} {
  const pick: Record<string, unknown> = {};
  for (const k of ['from', 'to'] as const) if (raw?.[k] !== undefined) pick[k] = raw[k];
  const r = DocumentsSummaryQuery.safeParse(pick);
  if (!r.success)
    throw new BadRequestException({ code: 'bad_query', message: 'Invalid documents period' });
  if (r.data.from > r.data.to)
    throw new BadRequestException({
      code: 'bad_range',
      message: 'Choose a valid date range (from on or before to)',
    });
  return r.data;
}

/** A filename-safe token: anything but letters, digits, '-' and '_' becomes '-'. */
export const fileToken = (s: string): string => s.replace(/[^0-9A-Za-z_-]/g, '-');

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Document not found' });

/** Invoices, credit notes and goods returns, and their stored PDFs. */
@Controller('documents')
export class DocumentsController {
  constructor(
    @Inject(AccountRepo) private readonly repo: AccountRepo,
    @Inject(DownloadLimit) private readonly limit: DownloadLimit,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
  ) {}

  @Get()
  @RequirePermission('documents.list')
  async list(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
  ): Promise<DocumentsResponse> {
    const filter = parseDocumentsQuery(raw);
    return this.repo.read(s, async (tx, { asOf, today }) => {
      // Ruling 345: each invoice carries its dispatch details and delivery state while
      // deliveries are on (DELIVERIES_ENABLED), for the roles that may see deliveries.
      const withDelivery = this.cfg.features.deliveries && can(s.role, 'deliveries.view');
      // Owner 27-11: each row names what it is for, for the roles that may read the lines.
      const preview = can(s.role, 'documents.pdf')
        ? { lines: true, shop: can(s.role, 'catalogue.view') }
        : null;
      const page = await this.repo.documents(
        tx,
        s.firmId,
        filter,
        today,
        withDelivery,
        null,
        preview,
      );
      return DocumentsResponse.parse({
        data: {
          items: page.items,
          nextCursor: page.last === null ? null : encodeCursor(page.last),
        },
        asOf: asOf.toISOString(),
      });
    });
  }

  /** Counts per type and status for one period: the list's chips and the Home tiles. */
  @Get('summary')
  @RequirePermission('documents.list')
  async summary(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
  ): Promise<DocumentsSummaryResponse> {
    const range = parseSummaryQuery(raw);
    return this.repo.read(s, async (tx, { asOf, today }) =>
      DocumentsSummaryResponse.parse({
        data: await this.repo.documentsSummary(tx, s.firmId, range, today),
        asOf: asOf.toISOString(),
      }),
    );
  }

  /**
   * One document's detail (Ruling 346): the row (with its delivery while deliveries are on), the
   * product lines and the totals. Another firm's id answers exactly like a missing one. The
   * lines show what the document's PDF shows (rates and amounts), so the same roles as the PDF
   * (documents.pdf: not the viewer).
   */
  @Get(':id')
  @RequirePermission('documents.pdf')
  async detail(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<DocumentDetailResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const withDelivery = this.cfg.features.deliveries && can(s.role, 'deliveries.view');
    const out = await this.repo.read(s, async (tx, { asOf, today }) => {
      const d = await this.repo.documentDetail(
        tx,
        s.firmId,
        id,
        today,
        withDelivery,
        can(s.role, 'catalogue.view'),
      );
      if (d === null) throw notFound();
      // Review 09-12 M4: the detail carries what the PDF carries (rates, tax, totals), so it spends
      // the same download budget (60 per person per hour, 300 per store per day) and is audited.
      await this.limit.take(s.personId, s.firmId);
      return DocumentDetailResponse.parse({ data: d, asOf: asOf.toISOString() });
    });
    await this.limit.audit(s, 'document.view', { document_id: id }, String(req.id));
    return out;
  }

  /**
   * The stored PDF, after session + role (guard), freshness and RLS (repo.read), and the
   * download limit. Another firm's id answers exactly like a missing one. No signed URLs.
   */
  @Get(':id/pdf')
  @RequirePermission('documents.pdf')
  async pdf(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Query() q: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    // Ruling 401: `as=view` shows the PDF on the page (the web's file viewer); the default stays
    // the saved file.
    const as = fileMode(q?.['as'], 'download');
    if (as === null)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid file request' });
    const { doc, bytes } = await this.repo.read(s, async (tx) => {
      const found = await this.repo.documentWithPdf(tx, s.firmId, id);
      if (found === null) throw notFound();
      await this.limit.take(s.personId, s.firmId);
      const pdf = await this.repo.documentPdfBytes(tx, s.firmId, id);
      if (pdf === null) throw notFound();
      return { doc: found, bytes: pdf };
    });
    await this.limit.audit(s, 'document.pdf', { document_id: id }, String(req.id));
    const name = `${fileToken(doc.code)}-${fileToken(doc.number)}.pdf`;
    if (as === 'view') {
      // Shown on the page: the client's document_view already counts it.
      inlineFramed(reply, 'application/pdf', name);
      return bytes;
    }
    // Ruling 398: the download as a usage event (never awaited).
    this.usage.record(s, String(req.id), {
      kind: 'document_download',
      subject: { type: 'document', id },
      props: { doc: doc.code },
    });
    void reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('cache-control', 'no-store');
    return bytes;
  }
}
