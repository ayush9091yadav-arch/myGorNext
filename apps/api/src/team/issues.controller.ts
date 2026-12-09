import {
  ISSUE_DAILY_PER_PERSON,
  ISSUE_LIST_DAYS,
  ISSUE_LIST_MAX,
  ISSUE_OPEN_PER_FIRM,
  type Issue,
  IssueCreate,
  IssueCreatedResponse,
  IssuesResponse,
  cleanIssueText,
  issueRef,
  issueTextProblem,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import type { Logger } from 'pino';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK, LOGGER } from '../infra.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';

interface IssueRow {
  id: string;
  type: Issue['type'];
  body: string;
  status: Issue['status'];
  created_at: Date;
  status_at: Date;
}

const COLUMNS = 'id, type, body, status, created_at, status_at';

const toIssue = (r: IssueRow): Issue => ({
  id: r.id,
  ref: issueRef(r.id),
  type: r.type,
  text: r.body,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  updatedAt: (r.status_at > r.created_at ? r.status_at : r.created_at).toISOString(),
});

/**
 * "Report a problem" (plan 9, rulings 141-145). Every role may report (issues.report). A person
 * sees only the reports THEY sent from the session's firm (a firm's other logins never see each
 * other's text). The firm, the person and the role come from the session, never the body; the
 * text is cleaned plain text (10-1,000 characters) and stays text. The worker pushes each report
 * to Sales Connect; its status comes back through the team feed. Logs carry ids, never the text.
 */
@Controller('issues')
export class IssuesController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Get()
  @RequirePermission('issues.report')
  async list(@CurrentSession() s: SessionData): Promise<IssuesResponse> {
    const now = this.clock.now();
    const rows = await this.db.run(s, async (tx) => {
      const r = await tx.query<IssueRow>(
        `SELECT ${COLUMNS} FROM dealer.partner_issue
          WHERE firm_id = $1 AND person_id = $2
            AND created_at >= now() - make_interval(days => $3)
          ORDER BY created_at DESC, id LIMIT $4`,
        [s.firmId, s.personId, ISSUE_LIST_DAYS, ISSUE_LIST_MAX],
      );
      return r.rows;
    });
    return IssuesResponse.parse({
      data: { items: rows.map(toIssue) },
      asOf: new Date(now).toISOString(),
    });
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('issues.report')
  async create(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
  ): Promise<IssueCreatedResponse> {
    const body = IssueCreate.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    const text = cleanIssueText(body.data.text);
    const problem = issueTextProblem(text);
    if (problem !== null)
      throw new BadRequestException({
        code: problem === 'too_short' ? 'issue_text_too_short' : 'issue_text_too_long',
        message:
          problem === 'too_short'
            ? 'Please write a little more (at least 10 characters).'
            : 'Please keep it under 1,000 characters.',
      });
    const row = await this.db.run(s, async (tx) => {
      // One report at a time per firm, so the limits hold under concurrent posts.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('partner_issue:' || $1::text))`, [
        s.firmId,
      ]);
      // The day is the database's IST day, the same clock as created_at.
      const c = await tx.query<{ today: number; open: number }>(
        `SELECT count(*) FILTER (
                  WHERE person_id = $2
                    AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata')
                                      AT TIME ZONE 'Asia/Kolkata')::int AS today,
                count(*) FILTER (WHERE status <> 'resolved')::int AS open
           FROM dealer.partner_issue WHERE firm_id = $1`,
        [s.firmId, s.personId],
      );
      const { today = 0, open = 0 } = c.rows[0] ?? {};
      // Review 09-12 L9: the store's open cap must not let other logins (two Viewers) silence the
      // Owner or a privacy request; those keep only the per-person daily cap.
      const capped = s.role !== 'owner' && body.data.type !== 'privacy';
      if (today >= ISSUE_DAILY_PER_PERSON || (capped && open >= ISSUE_OPEN_PER_FIRM)) return null;
      const r = await tx.query<IssueRow>(
        `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
        [s.firmId, s.personId, s.role, body.data.type, text],
      );
      return r.rows[0] ?? null;
    });
    if (row === null)
      throw new HttpException(
        {
          code: 'issue_limit',
          message: 'You have sent several reports already. Please contact GroNext team.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.log.info({ issue: row.id, type: row.type }, 'partner issue reported');
    return IssueCreatedResponse.parse({ data: toIssue(row) });
  }
}
