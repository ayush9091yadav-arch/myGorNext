import { describe, expect, it } from 'vitest';
import {
  ANNOUNCEMENT_MAX_DAYS,
  ANNOUNCEMENT_TEXT_MAX,
  AnnouncementResponse,
  AnnouncementsFeed,
  CLIENT_EVENT_KINDS,
  FULL_PRIVACY_NOTICE_MD,
  INVALIDATES,
  SERVER_EVENT_KINDS,
  announcementLinkPermission,
  announcementTextProblem,
  announcementTextReason,
  can,
  clientSubjectOk,
  currentAnnouncement,
  persistableOffline,
  usagePropsOk,
  type FeedAnnouncement,
} from '../src/index.js';

const A = '11111111-1111-4111-8111-111111111111';

const feedItem = (over: Partial<FeedAnnouncement> = {}): FeedAnnouncement => ({
  code: 'PA-2026-00001',
  text: 'Surat branch: orders after 6 PM are processed next working day',
  priority: 'normal',
  link: null,
  validFrom: '2026-11-30',
  validTill: '2026-12-07',
  publishedAt: '2026-11-30T09:12:00Z',
  audience: 'all',
  firms: [],
  ...over,
});

const feed = (items: unknown[]) => ({
  v: 1,
  kind: 'announcements',
  generatedAt: '2026-11-30T10:00:00Z',
  announcements: items,
});

describe('announcement text rule (Ruling 411)', () => {
  it('allows the words a cut-off or holiday notice needs', () => {
    for (const t of [
      'Surat branch: orders after 6 PM are processed next working day',
      'Deliveries closed on 25 Dec for Christmas',
      'Stock-taking at Surat on 30 Nov: no dispatch that day',
      'New HP scheme letter: see Letters',
      'Ahmedabad warehouse closed 1 Dec to 3 Dec',
    ])
      expect(announcementTextProblem(t), t).toBeNull();
  });

  it('refuses any price or amount, and says why', () => {
    for (const t of [
      'Rs 500 off on laptops',
      'rs.500 cashback',
      'INR 1000 extra',
      'Now 500/-',
      '₹ extra',
      'Only ₹999',
    ])
      expect(announcementTextProblem(t), t).toBe('price');
    expect(announcementTextReason('price')).toMatch(/No prices or amounts/);
  });

  it('refuses any percentage (a scheme value), and says why', () => {
    for (const t of ['10% extra on HP', '5 percent more', '2 per cent off', '12.5 % margin'])
      expect(announcementTextProblem(t), t).toBe('percent');
    expect(announcementTextReason('percent')).toMatch(/No percentages/);
  });

  it('refuses markup, links, e-mail and phone numbers as every partner text does', () => {
    expect(announcementTextProblem('<b>Hi</b>')).toBe('markup');
    expect(announcementTextProblem('see gronext.in')).toBe('link');
    expect(announcementTextProblem('mail a@b.co')).toBe('email');
    expect(announcementTextProblem('call 98250 12345')).toBe('phone');
  });

  it('refuses an empty or over-long text', () => {
    expect(announcementTextProblem('   ')).toBe('empty');
    expect(announcementTextProblem('x'.repeat(ANNOUNCEMENT_TEXT_MAX + 1))).toBe('long');
    expect(announcementTextProblem('x'.repeat(ANNOUNCEMENT_TEXT_MAX))).toBeNull();
    expect(ANNOUNCEMENT_TEXT_MAX).toBe(140);
  });
});

describe('SC-9 announcements feed v1', () => {
  it('accepts the contract example', () => {
    const r = AnnouncementsFeed.safeParse(
      feed([
        feedItem({ audience: 'firms', firms: ['C00012'], link: { target: 'orders', ref: null } }),
      ]),
    );
    expect(r.success).toBe(true);
  });

  it('requires both dates, at most 30 days apart, from before till', () => {
    expect(ANNOUNCEMENT_MAX_DAYS).toBe(30);
    const ok = (o: Partial<FeedAnnouncement>) =>
      AnnouncementsFeed.safeParse(feed([feedItem(o)])).success;
    expect(ok({ validFrom: '2026-11-01', validTill: '2026-12-01' })).toBe(true);
    expect(ok({ validFrom: '2026-11-01', validTill: '2026-12-02' })).toBe(false);
    expect(ok({ validFrom: '2026-12-02', validTill: '2026-12-01' })).toBe(false);
    expect(AnnouncementsFeed.safeParse(feed([{ ...feedItem(), validTill: null }])).success).toBe(
      false,
    );
  });

  it('checks the audience and firm list agree', () => {
    const ok = (o: Partial<FeedAnnouncement>) =>
      AnnouncementsFeed.safeParse(feed([feedItem(o)])).success;
    expect(ok({ audience: 'all', firms: ['C1'] })).toBe(false);
    expect(ok({ audience: 'firms', firms: [] })).toBe(false);
    expect(ok({ audience: 'firms', firms: ['C1', 'C2'] })).toBe(true);
  });

  it('checks link targets and their refs', () => {
    const ok = (link: unknown) =>
      AnnouncementsFeed.safeParse(feed([{ ...feedItem(), link }])).success;
    expect(ok({ target: 'product', ref: 'NB-14' })).toBe(true);
    expect(ok({ target: 'offer', ref: 'BO-1' })).toBe(true);
    expect(ok({ target: 'brand', ref: 'HP' })).toBe(true);
    expect(ok({ target: 'letter', ref: 'PL-1' })).toBe(true);
    expect(ok({ target: 'outstanding', ref: null })).toBe(true);
    expect(ok({ target: 'help', ref: 'report' })).toBe(true);
    expect(ok({ target: 'help', ref: 'anything' })).toBe(false);
    expect(ok({ target: 'product', ref: null })).toBe(false);
    expect(ok({ target: 'orders', ref: 'x' })).toBe(false);
    expect(ok({ target: 'web', ref: 'https://x' })).toBe(false);
  });

  it('refuses unknown keys (never a maker, approver, reason or audience rule)', () => {
    for (const extra of [{ approvedBy: 'x' }, { branches: ['SRT'] }, { reason: 'x' }])
      expect(AnnouncementsFeed.safeParse(feed([{ ...feedItem(), ...extra }])).success).toBe(false);
  });
});

describe('one at a time (Ruling 411)', () => {
  const row = (o: {
    id: string;
    priority: 'urgent' | 'normal';
    publishedAt: string;
    code: string;
  }) => ({
    ...o,
    validFrom: '2026-11-30',
    validTill: '2026-12-07',
  });
  it('urgent first, then the newest, then the code; only current ones', () => {
    const list = [
      row({ id: 'a', priority: 'normal', publishedAt: '2026-11-30T10:00:00Z', code: 'A' }),
      row({ id: 'b', priority: 'urgent', publishedAt: '2026-11-29T10:00:00Z', code: 'B' }),
      row({ id: 'c', priority: 'urgent', publishedAt: '2026-11-30T08:00:00Z', code: 'C' }),
    ];
    expect(currentAnnouncement(list, '2026-12-01')?.id).toBe('c');
    expect(currentAnnouncement(list.slice(0, 1), '2026-12-01')?.id).toBe('a');
    expect(currentAnnouncement(list, '2026-12-08')).toBeNull();
    expect(currentAnnouncement(list, '2026-11-29')).toBeNull();
    const tie = [
      row({ id: 'y', priority: 'normal', publishedAt: '2026-11-30T10:00:00Z', code: 'Y' }),
      row({ id: 'x', priority: 'normal', publishedAt: '2026-11-30T10:00:00Z', code: 'X' }),
    ];
    expect(currentAnnouncement(tie, '2026-12-01')?.id).toBe('x');
  });
});

describe('API answer, access and usage', () => {
  it('GET /announcements/current: one or none, with its as-of', () => {
    expect(
      AnnouncementResponse.safeParse({ data: null, asOf: '2026-11-30T10:00:00.000Z' }).success,
    ).toBe(true);
    expect(
      AnnouncementResponse.safeParse({
        data: { id: A, text: 'Hi', priority: 'urgent', link: { target: 'product', id: A } },
        asOf: '2026-11-30T10:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      AnnouncementResponse.safeParse({
        data: { id: A, text: 'Hi', priority: 'urgent', link: null, code: 'PA-1' },
        asOf: '2026-11-30T10:00:00.000Z',
      }).success,
    ).toBe(false);
  });

  it('every role sees announcements; a link only for a role that may open its page', () => {
    for (const r of ['owner', 'accounts', 'purchaser', 'viewer'] as const)
      expect(can(r, 'announcements.view')).toBe(true);
    expect(announcementLinkPermission('product')).toBe('catalogue.view');
    expect(announcementLinkPermission('orders')).toBe('orders.view');
    expect(announcementLinkPermission('outstanding')).toBe('credit.view');
    expect(announcementLinkPermission('help')).toBe('issues.report');
  });

  it('announcement_view from the client, announcement_dismiss from the API', () => {
    expect(CLIENT_EVENT_KINDS).toContain('announcement_view');
    expect(SERVER_EVENT_KINDS).toContain('announcement_dismiss');
    expect(clientSubjectOk({ kind: 'announcement_view', subjectId: A })).toBe(true);
    expect(clientSubjectOk({ kind: 'announcement_view', subjectId: 'PA-1' })).toBe(false);
    expect(usagePropsOk('announcement_view', {})).toBe(true);
    expect(usagePropsOk('announcement_dismiss', {})).toBe(true);
  });

  it('the privacy notice names it (Ruling 398)', () => {
    expect(FULL_PRIVACY_NOTICE_MD).toContain(
      'notifications you open, announcements you see or close',
    );
  });

  it('kept offline (Ruling 396), stale after a dismiss', () => {
    expect(persistableOffline('/announcements/current')).toBe(true);
    expect(INVALIDATES.announcementDismissed).toEqual(['/announcements']);
  });
});
