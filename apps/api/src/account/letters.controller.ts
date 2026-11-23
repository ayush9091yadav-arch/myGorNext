import {
  istToday,
  LETTER_FILE_MIME,
  LETTER_LIMITS,
  type LetterCard,
  type LetterFileType,
  type LetterKind,
  LetterResponse,
  LettersQuery,
  LettersResponse,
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
import { type Clock, CLOCK } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import { DownloadLimit } from './download-limit.js';
import { fileMode, inlineFramed } from './framed-file.js';

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Letter not found' });

interface Row {
  id: string;
  kind: LetterKind;
  brand_code: string | null;
  brand: string | null;
  title: string;
  note: string | null;
  letter_date: string;
  valid_from: string | null;
  valid_till: string | null;
  unread: boolean;
}

/**
 * The letters this session may read: RLS on catalogue.letter keeps them to the firm's audience
 * (Ruling 401); here only letters whose files are all held (`ready`) and that are not over their
 * 12 months after valid-till. $1 person, $2 IST today.
 */
const LETTERS = `
  SELECT l.id, l.kind, l.brand_code, b.name AS brand, l.title, l.note,
         to_char(l.letter_date, 'YYYY-MM-DD') AS letter_date,
         to_char(l.valid_from, 'YYYY-MM-DD') AS valid_from,
         to_char(l.valid_till, 'YYYY-MM-DD') AS valid_till,
         NOT EXISTS (SELECT 1 FROM dealer.letter_read r
                      WHERE r.letter_id = l.id AND r.person_id = $1) AS unread
    FROM catalogue.letter l
    LEFT JOIN catalogue.brand b ON b.code = l.brand_code
   WHERE l.ready
     AND (l.valid_till IS NULL
          OR l.valid_till >= $2::date - ${LETTER_LIMITS.olderDays})`;

function card(r: Row, today: string): LetterCard {
  return {
    id: r.id,
    kind: r.kind,
    brand: r.brand_code === null ? null : (r.brand ?? r.brand_code),
    brandCode: r.brand_code,
    title: r.title,
    letterDate: r.letter_date,
    validTill: r.valid_till,
    older: r.valid_till !== null && r.valid_till < today,
    unread: r.unread,
  };
}

/** The file name a partner gets: plain letters, digits, spaces, dots, dashes, underscores. */
const safeName = (name: string, type: LetterFileType): string => {
  const ext = type === 'jpeg' ? 'jpg' : type;
  const base = name
    .replace(/\.(pdf|jpe?g|png)$/i, '')
    .replace(/[^A-Za-z0-9 ._-]+/g, '-')
    .trim()
    .slice(0, 80);
  return `${base || 'letter'}.${ext}`;
};

/**
 * Letters (Ruling 401): GroNext scheme letters and the brands' letters, for Owner and Purchaser
 * (`letters.view`). Another firm's letter, a letter not ready, and an unknown id all answer 404.
 * The files are served from the portal database only (never a Sales Connect or public link),
 * after the session, the role, RLS and the download budget.
 */
@Controller('letters')
export class LettersController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DownloadLimit) private readonly limit: DownloadLimit,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
  ) {}

  @Get()
  @RequirePermission('letters.view')
  async list(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<LettersResponse> {
    // Only the known keys are read: a firm id or any other key is ignored.
    const pick: Record<string, unknown> = {};
    for (const k of ['kind', 'brand'] as const) if (raw?.[k] !== undefined) pick[k] = raw[k];
    const parsed = LettersQuery.safeParse(pick);
    if (!parsed.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid letters filter' });
    const f = parsed.data;
    const today = istToday(new Date(this.clock.now()));
    return this.db.run(
      s,
      async (tx) => {
        const asOf = await syncedAt(tx, this.clock.now());
        const rows = (
          await tx.query<Row>(`${LETTERS} ORDER BY l.letter_date DESC, l.published_at DESC, l.id`, [
            s.personId,
            today,
          ])
        ).rows;
        const all = rows.map((r) => card(r, today));
        const shown = all.filter(
          (l) =>
            (f.kind === undefined || l.kind === f.kind) &&
            (f.brand === undefined || l.brandCode === f.brand),
        );
        const brands = new Map<string, string>();
        for (const l of all) if (l.brandCode !== null) brands.set(l.brandCode, l.brand ?? '');
        return LettersResponse.parse({
          data: {
            letters: shown,
            unread: all.filter((l) => l.unread && !l.older).length,
            kinds: [...new Set(all.map((l) => l.kind))],
            brands: [...brands]
              .map(([code, name]) => ({ code, name }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          },
          asOf: asOf.toISOString(),
        });
      },
      { snapshot: true },
    );
  }

  /** One letter with its files; opening it marks it read for this person. */
  @Get(':id')
  @RequirePermission('letters.view')
  async one(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<LetterResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const today = istToday(new Date(this.clock.now()));
    return this.db.run(s, async (tx) => {
      const asOf = await syncedAt(tx, this.clock.now());
      const r = (await tx.query<Row>(`${LETTERS} AND l.id = $3`, [s.personId, today, id])).rows[0];
      if (r === undefined) throw notFound();
      const files = await tx.query<{
        id: string;
        name: string;
        type: LetterFileType;
        bytes: number;
      }>(
        'SELECT id, name, type, bytes FROM catalogue.letter_file WHERE letter_id = $1 ORDER BY ord, id',
        [id],
      );
      await tx.query(
        `INSERT INTO dealer.letter_read (letter_id, firm_id, person_id) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [id, s.firmId, s.personId],
      );
      return LetterResponse.parse({
        data: {
          ...card(r, today),
          unread: false,
          note: r.note,
          validFrom: r.valid_from,
          files: files.rows,
        },
        asOf: asOf.toISOString(),
      });
    });
  }

  /**
   * One file's bytes: `as=view` (the default, shown on the page: inline) or `as=download`
   * (Download / Share: an attachment, recorded as `letter_download`). Both count against the
   * download budget. Another firm's letter or file is 404, exactly as a missing one.
   */
  @Get(':id/files/:fileId')
  @RequirePermission('letters.view')
  async file(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Query() raw: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const uuid = z.uuid();
    if (!uuid.safeParse(id).success || !uuid.safeParse(fileId).success) throw notFound();
    const as = fileMode(raw?.['as'], 'view');
    if (as === null)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid file request' });
    const today = istToday(new Date(this.clock.now()));
    const f = await this.db.run(s, async (tx) => {
      const ok = await tx.query(`${LETTERS} AND l.id = $3`, [s.personId, today, id]);
      if (ok.rowCount === 0) throw notFound();
      const row = (
        await tx.query<{ name: string; type: LetterFileType; content: Buffer | null }>(
          `SELECT name, type, content FROM catalogue.letter_file
            WHERE id = $1 AND letter_id = $2 AND content IS NOT NULL`,
          [fileId, id],
        )
      ).rows[0];
      if (row === undefined || row.content === null) throw notFound();
      await this.limit.take(s.personId, s.firmId);
      return row as { name: string; type: LetterFileType; content: Buffer };
    });
    if (as === 'download')
      this.usage.record(s, String(req.id), {
        kind: 'letter_download',
        subject: { type: 'letter', id },
        props: { type: f.type },
      });
    const name = safeName(f.name, f.type);
    if (as === 'view') inlineFramed(reply, LETTER_FILE_MIME[f.type], name);
    else
      void reply
        .header('content-type', LETTER_FILE_MIME[f.type])
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('cache-control', 'no-store');
    return f.content;
  }
}

async function syncedAt(tx: DealerTx, now: number): Promise<Date> {
  const r = await tx.query<{ at: Date | null }>(
    'SELECT synced_at AS at FROM catalogue.letter_sync_state WHERE id',
  );
  return r.rows[0]?.at ?? new Date(now);
}
