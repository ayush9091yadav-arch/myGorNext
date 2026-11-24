import { describe, expect, it } from 'vitest';
import {
  DEV_DESK_LINES,
  ISSUE_TEXT_MAX,
  ISSUE_TYPE_LABELS,
  IssueCreate,
  IssuePush,
  IssuePushAck,
  IssueType,
  IssuesResponse,
  Role,
  TeamFeed,
  TeamResponse,
  can,
  cleanIssueText,
  formatPhone,
  issueFormProblem,
  issueSendErrorText,
  issueRef,
  issueReplyLine,
  issueTextProblem,
  isFirmName,
  resolveTeam,
  teamNameProblem,
  type TeamFacts,
} from '../src/index.js';

const DESKS = { it: '+910000000101', ce_sda: '+910000000102' };
const facts = (over: Partial<TeamFacts> = {}): TeamFacts => ({
  territory: null,
  buys: [],
  salesPerson: null,
  owners: null,
  ...over,
});

describe('resolveTeam (rulings 139-140)', () => {
  it('no facts: desk-only cards for IT and for CE & SDA, never empty', () => {
    const t = resolveTeam(null, DESKS);
    expect(t.territory).toBeNull();
    expect(t.home).toEqual([
      {
        categories: ['IT'],
        name: 'GroNext IT desk',
        named: false,
        line: { label: 'IT line', phone: DESKS.it },
      },
      {
        categories: ['CE', 'SDA'],
        name: 'GroNext CE & SDA desk',
        named: false,
        line: { label: 'CE & SDA line', phone: DESKS.ce_sda },
      },
    ]);
    expect(t.byCategory.IT.name).toBe('GroNext IT desk');
    expect(t.byCategory.CE.name).toBe('GroNext CE & SDA desk');
    expect(t.byCategory.SDA.line.phone).toBe(DESKS.ce_sda);
  });

  it('territory owner wins over the salesperson, per category', () => {
    const t = resolveTeam(
      facts({
        territory: 'Ahmedabad West',
        buys: ['IT', 'CE'],
        salesPerson: 'Ravi Patel',
        owners: { IT: 'Meera Shah', CE: null, SDA: 'Arjun Rao' },
      }),
      DESKS,
    );
    expect(t.territory).toBe('Ahmedabad West');
    expect(t.byCategory.IT).toMatchObject({ name: 'Meera Shah', named: true });
    expect(t.byCategory.IT.line).toEqual({ label: 'IT line', phone: DESKS.it });
    // CE has no territory owner: the salesperson, with the CE & SDA line
    expect(t.byCategory.CE).toMatchObject({ name: 'Ravi Patel', named: true });
    expect(t.byCategory.CE.line).toEqual({ label: 'CE & SDA line', phone: DESKS.ce_sda });
    // SDA is not bought: desk only, even though the map names an owner
    expect(t.byCategory.SDA).toMatchObject({ name: 'GroNext CE & SDA desk', named: false });
    expect(t.home.map((c) => [c.categories, c.name])).toEqual([
      [['IT'], 'Meera Shah'],
      [['CE'], 'Ravi Patel'],
      [['SDA'], 'GroNext CE & SDA desk'],
    ]);
  });

  it('the salesperson covers every bought category when there is no map; CE and SDA merge', () => {
    const t = resolveTeam(facts({ buys: ['CE', 'SDA', 'IT'], salesPerson: 'Ravi Patel' }), DESKS);
    expect(t.home.map((c) => [c.categories, c.name, c.line.label])).toEqual([
      [['IT'], 'Ravi Patel', 'IT line'],
      [['CE', 'SDA'], 'Ravi Patel', 'CE & SDA line'],
    ]);
  });

  it("review P1 point 17: the dealer's own firm is never shown as its contact", () => {
    expect(isFirmName('Sunrise Traders', 'Sunrise Traders (Navsari)')).toBe(true);
    expect(isFirmName('SUNRISE TRADERS PVT. LTD.', 'Sunrise Traders')).toBe(true);
    expect(isFirmName('Sample Salesperson', 'Sunrise Traders (Navsari)')).toBe(false);
    expect(isFirmName('Sunrise', 'Sunrise Traders')).toBe(false);
    expect(isFirmName('Sample Salesperson', null)).toBe(false);
    // the firm in every slot: each card falls back to its category's desk
    const own = 'Sunrise Traders';
    const t = resolveTeam(
      facts({
        buys: ['IT', 'CE', 'SDA'],
        salesPerson: own,
        owners: { IT: own, CE: own, SDA: own },
        firmName: 'Sunrise Traders (Navsari)',
      }),
      DESKS,
    );
    expect(t.home.map((c) => [c.name, c.named])).toEqual([
      ['GroNext IT desk', false],
      ['GroNext CE & SDA desk', false],
    ]);
    // an owner who is the firm falls back to the real salesperson
    const u = resolveTeam(
      facts({
        buys: ['IT'],
        salesPerson: 'Sample Salesperson',
        owners: { IT: own, CE: null, SDA: null },
        firmName: own,
      }),
      DESKS,
    );
    expect(u.byCategory.IT).toMatchObject({ name: 'Sample Salesperson', named: true });
  });

  it('per-category salespeople sent as territoryOwners name the right person per card (Ruling 303)', () => {
    // The pilot walkthrough's issue 1: IT and CE & SDA have different salespeople.
    const feed = TeamFeed.parse({
      v: 1,
      kind: 'team',
      generatedAt: '2026-11-22T06:00:00Z',
      firms: [
        {
          cardCode: 'C-DEV-0001',
          territory: 'Ahmedabad West',
          buys: ['IT', 'CE', 'SDA'],
          salesPerson: { name: 'Ravi Patel' },
          territoryOwners: {
            IT: { name: 'Ravi Patel' },
            CE: { name: 'Kiran Rao' },
            SDA: { name: 'Kiran Rao' },
          },
          issues: [],
        },
      ],
    });
    const f = feed.firms[0]!;
    const owners = f.territoryOwners;
    const t = resolveTeam(
      facts({
        territory: f.territory,
        buys: f.buys,
        salesPerson: f.salesPerson?.name ?? null,
        owners: owners && {
          IT: owners.IT?.name ?? null,
          CE: owners.CE?.name ?? null,
          SDA: owners.SDA?.name ?? null,
        },
      }),
      DESKS,
    );
    expect(t.home.map((c) => [c.categories, c.name, c.line.label])).toEqual([
      [['IT'], 'Ravi Patel', 'IT line'],
      [['CE', 'SDA'], 'Kiran Rao', 'CE & SDA line'],
    ]);
    expect(t.byCategory.CE.name).toBe('Kiran Rao');
    expect(t.byCategory.SDA.name).toBe('Kiran Rao');
    // CE and SDA with different people: three cards
    const three = resolveTeam(
      facts({
        buys: ['IT', 'CE', 'SDA'],
        salesPerson: 'Ravi Patel',
        owners: { IT: 'Ravi Patel', CE: 'Kiran Rao', SDA: 'Arjun Rao' },
      }),
      DESKS,
    );
    expect(three.home.map((c) => [c.categories, c.name])).toEqual([
      [['IT'], 'Ravi Patel'],
      [['CE'], 'Kiran Rao'],
      [['SDA'], 'Arjun Rao'],
    ]);
    // A bought category the map leaves null falls back to the salesperson (Ruling 140), so
    // Sales Connect must name every bought category it knows.
    const gap = resolveTeam(
      facts({
        buys: ['IT', 'CE'],
        salesPerson: 'Ravi Patel',
        owners: { IT: 'Ravi Patel', CE: null, SDA: null },
      }),
      DESKS,
    );
    expect(gap.byCategory.CE.name).toBe('Ravi Patel');
  });

  it('a firm that buys nothing named gets the desks', () => {
    const t = resolveTeam(facts({ buys: ['IT'] }), DESKS);
    expect(t.home.every((c) => !c.named)).toBe(true);
    expect(t.home).toHaveLength(2);
  });

  it('every card has a desk phone and never a personal number', () => {
    const t = resolveTeam(
      facts({ buys: ['IT', 'CE', 'SDA'], salesPerson: 'Ravi Patel', owners: null }),
      DESKS,
    );
    for (const c of [...t.home, ...Object.values(t.byCategory)])
      expect([DESKS.it, DESKS.ce_sda]).toContain(c.line.phone);
    expect(TeamResponse.parse({ data: t, asOf: '2026-11-22T06:00:00.000Z' }).data).toEqual(t);
  });

  it('a desk phone reads in groups', () => {
    expect(formatPhone('+910000000101')).toBe('+91 00000 00101');
    expect(formatPhone('+4420123456')).toBe('+4420123456');
  });

  it('dev desk lines are synthetic +9100 numbers', () => {
    expect(DEV_DESK_LINES.it).toMatch(/^\+9100\d{8}$/);
    expect(DEV_DESK_LINES.ce_sda).toMatch(/^\+9100\d{8}$/);
  });
});

describe('team feed (SC-6, docs/team-issues-contract.md)', () => {
  const firm = {
    cardCode: 'C00012',
    territory: 'Ahmedabad West',
    buys: ['IT', 'CE'],
    salesPerson: { name: 'Ravi Patel' },
    territoryOwners: { IT: { name: 'Meera Shah' }, CE: null, SDA: null },
    issues: [
      {
        id: '0b6f2a52-4d1e-4c1a-9b3e-0d5c6f7a8b90',
        status: 'in_progress',
        updatedAt: '2026-11-22T05:00:00Z',
      },
    ],
  };
  const doc = { v: 1, kind: 'team', generatedAt: '2026-11-22T06:00:00Z', firms: [firm] };

  it('accepts the contract example', () => {
    expect(TeamFeed.parse(doc).firms[0]?.cardCode).toBe('C00012');
  });

  it('is strict: no phone or mobile key for a person, no unknown key anywhere', () => {
    for (const bad of [
      { ...doc, extra: 1 },
      { ...doc, firms: [{ ...firm, salesPerson: { name: 'Ravi', mobile: '+919800000000' } }] },
      { ...doc, firms: [{ ...firm, salesPerson: { name: 'Ravi', phone: '98000' } }] },
      { ...doc, firms: [{ ...firm, deskPhone: '+911234' }] },
      { ...doc, kind: 'offers' },
      { ...doc, firms: [{ ...firm, buys: ['IT', 'COOLER'] }] },
      {
        ...doc,
        firms: [{ ...firm, issues: [{ ...firm.issues[0], status: 'closed' }] }],
      },
    ])
      expect(TeamFeed.safeParse(bad).success).toBe(false);
  });

  it('a person name must be a plain name', () => {
    expect(teamNameProblem('Ravi Patel')).toBeNull();
    expect(teamNameProblem('Ravi 98250 12345')).toBe('phone');
    expect(teamNameProblem('Ravi <b>')).toBe('markup');
    expect(teamNameProblem('ravi@gronext.in')).toBe('email');
    expect(teamNameProblem('www.x.in')).toBe('link');
  });

  it('a name never carries a number to call, however it is spelt (ruling 139)', () => {
    for (const ok of [
      'Meera Shah',
      "Ravi O'Brien-Shah (IT)",
      'A. K. Patel & Sons',
      'રવિ પટેલ',
      'Ahmedabad West 2',
      'Zone 12/A',
    ])
      expect(teamNameProblem(ok), ok).toBeNull();
    for (const bad of [
      'Ravi 98250/12345',
      'Ravi 98250\u201312345',
      'Ravi 98250,12345',
      'Ravi 98250_12345',
      'Ravi 98250 x 12345',
      'Ravi call 982501234',
      'Ravi 98250',
      // Devanagari and full-width digits
      'Ravi \u096f\u096e\u0968\u096b\u0966\u0967\u0968\u0969\u096a\u096b',
      'Ravi \uff19\uff18\uff12\uff15\uff10\uff11\uff12\uff13\uff14\uff15',
    ])
      expect(teamNameProblem(bad), bad).toBe('phone');
    for (const bad of ['Ravi +91', 'Ravi: desk', 'Ravi\nPatel', 'Ravi = 5', 'Ravi \u260e'])
      expect(teamNameProblem(bad), bad).toBe('markup');
  });
});

describe('issues', () => {
  it('types and labels (ruling 141)', () => {
    expect(IssueType.options).toEqual([
      'ledger_mismatch',
      'document_missing',
      'delivery',
      'login',
      'privacy',
      'other',
    ]);
    expect(Object.values(ISSUE_TYPE_LABELS)).toEqual([
      'Ledger mismatch',
      'Document missing',
      'Delivery',
      'Login',
      'Privacy request',
      'Other',
    ]);
  });

  it('reply line: privacy is acknowledged, the rest replied to, never a countdown', () => {
    expect(issueReplyLine('privacy')).toBe('Acknowledged within 1 working day');
    for (const t of IssueType.options.filter((x) => x !== 'privacy'))
      expect(issueReplyLine(t)).toBe('We reply within 1 working day');
  });

  it('cleans text: controls out, lines kept, spaces collapsed', () => {
    expect(cleanIssueText('  a\u0000b\t\tc  \r\n\r\n\r\n\r\nnext​ line  ')).toBe(
      'a b c\n\nnext line',
    );
    expect(issueTextProblem('short')).toBe('too_short');
    expect(issueTextProblem('x'.repeat(ISSUE_TEXT_MAX + 1))).toBe('too_long');
    expect(issueTextProblem('Invoice IN 1234 is missing')).toBeNull();
  });

  it('form check and send errors read the same on web and app', () => {
    expect(issueFormProblem('', 'Invoice IN 1234 is missing')).toBe(
      'Choose what the problem is about.',
    );
    expect(issueFormProblem('other', '  short   ')).toMatch(/at least 10 characters/);
    expect(issueFormProblem('other', 'x'.repeat(1001))).toBe('Keep it under 1,000 characters.');
    expect(issueFormProblem('delivery', 'Late by two days')).toBeNull();
    expect(issueSendErrorText('issue_limit')).toMatch(/call your GroNext team/);
    expect(issueSendErrorText('network')).toMatch(/connection/);
    expect(issueSendErrorText(undefined)).toBe('Not sent. Please try again in a minute.');
  });

  it('IssueCreate is strict and caps the raw text', () => {
    expect(IssueCreate.safeParse({ type: 'other', text: 'hello there' }).success).toBe(true);
    expect(IssueCreate.safeParse({ type: 'other', text: 'x', firmId: 'y' }).success).toBe(false);
    expect(IssueCreate.safeParse({ type: 'scheme', text: 'hello there' }).success).toBe(false);
    expect(IssueCreate.safeParse({ type: 'other', text: 'x'.repeat(4001) }).success).toBe(false);
  });

  it('a reference is short and stable', () => {
    expect(issueRef('0b6f2a52-4d1e-4c1a-9b3e-0d5c6f7a8b90')).toBe('PP-0B6F2A52');
  });

  it('the push body and its ack are strict', () => {
    const body = {
      v: 1,
      kind: 'issue',
      id: '0b6f2a52-4d1e-4c1a-9b3e-0d5c6f7a8b90',
      firm: 'C00012',
      user: { ref: 'PU-00001', name: 'Partner One', role: 'owner' },
      type: 'other',
      text: 'Please call me about the bill.',
      createdAt: '2026-11-22T06:00:00.000Z',
    };
    expect(IssuePush.parse(body)).toEqual(body);
    expect(IssuePush.safeParse({ ...body, mobile: '+91' }).success).toBe(false);
    expect(
      IssuePushAck.safeParse({ v: 1, kind: 'issue_ack', id: body.id, name: 'PI-0001' }).success,
    ).toBe(true);
    expect(IssuesResponse.safeParse({ data: { items: [] }, asOf: body.createdAt }).success).toBe(
      true,
    );
  });

  it('every role may see the team and report (ruling 142)', () => {
    for (const r of Role.options) {
      expect(can(r, 'team.view')).toBe(true);
      expect(can(r, 'issues.report')).toBe(true);
    }
  });
});
