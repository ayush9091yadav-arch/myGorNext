import { describe, expect, it } from 'vitest';
import {
  IN_APP_ONLY_KINDS,
  MESSAGE_KINDS,
  NOTIFICATION_PERMISSION,
  NOTIFICATION_PRICE_BEARING,
  ORDER_ISSUE_BODY_LIMIT,
  ORDER_ISSUE_NOTE_MAX,
  ORDER_ISSUE_PHOTO_MAX_BYTES,
  ORDER_ISSUE_TYPE_LABELS,
  OrderIssue,
  OrderIssueCreate,
  OrderIssuePush,
  OrderIssuePushAck,
  OrderIssueStatusAnswer,
  OrderIssueType,
  Role,
  SERVER_EVENT_KINDS,
  cleanOrderIssueNote,
  kindsFor,
  notificationText,
  orderIssueErrorText,
  orderIssueFormProblem,
  orderIssueNoteProblem,
  orderIssuePhotoProblem,
  orderIssueRef,
  stockKeysIn,
  usagePropsOk,
} from '../src/index.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const WEBP = new Uint8Array(
  [...'RIFF']
    .map((c) => c.charCodeAt(0))
    .concat(
      [0, 0, 0, 0],
      [...'WEBP'].map((c) => c.charCodeAt(0)),
    ),
);
const ID = '00000000-0000-4000-8000-0000000000e1';
const ORDER = '00000000-0000-4000-8000-0000000000b1';

describe('order help types and words (Ruling 405)', () => {
  it('has the six choices in the sheet order, with plain labels', () => {
    expect(OrderIssueType.options).toEqual([
      'missing_item',
      'damaged_item',
      'wrong_item',
      'delivery_delay',
      'invoice_price',
      'other',
    ]);
    expect(Object.values(ORDER_ISSUE_TYPE_LABELS)).toEqual([
      'Missing item',
      'Damaged item',
      'Wrong item',
      'Delivery delay',
      'Invoice / price question',
      'Other',
    ]);
  });

  it('never calls it a return, RMA or replacement', () => {
    const words = [...Object.values(ORDER_ISSUE_TYPE_LABELS), orderIssueErrorText('issue_limit')];
    for (const w of words) expect(w).not.toMatch(/\bRMA\b|return request|replacement/i);
  });

  it('refs read PH- and the first 8 hex digits', () => {
    expect(orderIssueRef('1a2b3c4d-0000-4000-8000-000000000000')).toBe('PH-1A2B3C4D');
  });
});

describe('the note', () => {
  it('is optional: empty or spaces is no note', () => {
    expect(cleanOrderIssueNote(undefined)).toBeNull();
    expect(cleanOrderIssueNote('  \n \t ')).toBeNull();
    expect(orderIssueNoteProblem(null)).toBeNull();
  });
  it('is cleaned plain text and at most 500 characters', () => {
    expect(cleanOrderIssueNote(' Box  torn\r\n\r\n\r\nscreen​ cracked ')).toBe(
      'Box torn\n\nscreen cracked',
    );
    expect(orderIssueNoteProblem('x'.repeat(ORDER_ISSUE_NOTE_MAX))).toBeNull();
    expect(orderIssueNoteProblem('x'.repeat(ORDER_ISSUE_NOTE_MAX + 1))).toBe('too_long');
    // characters, not UTF-16 units
    expect(orderIssueNoteProblem('😀'.repeat(ORDER_ISSUE_NOTE_MAX))).toBeNull();
  });
  it('the form says what is wrong before sending', () => {
    expect(orderIssueFormProblem('', '', 0)).toMatch(/Choose/);
    expect(orderIssueFormProblem('other', 'x'.repeat(501), 0)).toMatch(/500/);
    expect(orderIssueFormProblem('other', '', 5)).toMatch(/4 photos/);
    expect(orderIssueFormProblem('damaged_item', '', 4)).toBeNull();
  });
});

describe('photos', () => {
  it('accepts JPEG, PNG and WebP whose bytes match the type', () => {
    expect(orderIssuePhotoProblem('image/jpeg', JPEG)).toBeNull();
    expect(orderIssuePhotoProblem('image/png', PNG)).toBeNull();
    expect(orderIssuePhotoProblem('image/webp', WEBP)).toBeNull();
  });
  it('refuses other types, empty, too large and a type that lies', () => {
    expect(orderIssuePhotoProblem('image/gif', JPEG)).toBe('bad_type');
    expect(orderIssuePhotoProblem('image/svg+xml', JPEG)).toBe('bad_type');
    expect(orderIssuePhotoProblem('image/jpeg', new Uint8Array())).toBe('empty');
    const big = new Uint8Array(ORDER_ISSUE_PHOTO_MAX_BYTES + 1);
    big.set(JPEG);
    expect(orderIssuePhotoProblem('image/jpeg', big)).toBe('too_large');
    expect(orderIssuePhotoProblem('image/png', JPEG)).toBe('not_that_type');
    expect(orderIssuePhotoProblem('image/jpeg', new TextEncoder().encode('<svg>'))).toBe(
      'not_that_type',
    );
  });
  it('the create body takes at most 4 base64 photos and nothing else', () => {
    const photo = { contentType: 'image/jpeg', data: '/9j/4A==' };
    expect(OrderIssueCreate.safeParse({ type: 'other' }).success).toBe(true);
    expect(
      OrderIssueCreate.safeParse({ type: 'other', photos: Array(4).fill(photo) }).success,
    ).toBe(true);
    expect(
      OrderIssueCreate.safeParse({ type: 'other', photos: Array(5).fill(photo) }).success,
    ).toBe(false);
    expect(
      OrderIssueCreate.safeParse({ type: 'other', photos: [{ ...photo, data: 'not base64!' }] })
        .success,
    ).toBe(false);
    // the firm and the order come from the session and the URL, never the body
    expect(OrderIssueCreate.safeParse({ type: 'other', firm: 'C1' }).success).toBe(false);
    expect(OrderIssueCreate.safeParse({ type: 'other', orderId: ORDER }).success).toBe(false);
    expect(OrderIssueCreate.safeParse({ type: 'return' }).success).toBe(false);
    expect(ORDER_ISSUE_BODY_LIMIT).toBeGreaterThan(4 * ORDER_ISSUE_PHOTO_MAX_BYTES);
    expect(ORDER_ISSUE_BODY_LIMIT).toBeLessThan(7 * 1024 * 1024);
  });
});

describe('the wire (SC-7 sibling)', () => {
  const push = {
    v: 1,
    kind: 'order_issue',
    id: ID,
    orderId: ORDER,
    firm: 'C00012',
    placedBy: { ref: 'PU-00001', name: 'Partner One', role: 'purchaser' },
    type: 'damaged_item',
    text: 'Box was torn',
    photos: [{ contentType: 'image/jpeg', data: '/9j/4A==' }],
    createdAt: '2026-11-23T08:00:00.000Z',
  };
  it('the push is strict and names only an owner or purchaser', () => {
    expect(OrderIssuePush.safeParse(push).success).toBe(true);
    expect(OrderIssuePush.safeParse({ ...push, text: null, photos: [] }).success).toBe(true);
    expect(OrderIssuePush.safeParse({ ...push, amount: '1.00' }).success).toBe(false);
    expect(
      OrderIssuePush.safeParse({ ...push, placedBy: { ...push.placedBy, role: 'viewer' } }).success,
    ).toBe(false);
    expect(OrderIssuePush.safeParse({ ...push, text: 'x'.repeat(501) }).success).toBe(false);
  });
  it('the ack is order_issue_ack', () => {
    expect(
      OrderIssuePushAck.safeParse({ v: 1, kind: 'order_issue_ack', id: ID, name: 'PI-0001' })
        .success,
    ).toBe(true);
    expect(
      OrderIssuePushAck.safeParse({ v: 1, kind: 'order_ack', id: ID, name: 'PI-0001' }).success,
    ).toBe(false);
  });
  it('the status answer is strict: no author, no internal note, no stock key', () => {
    const answer = {
      v: 1,
      kind: 'order_issue_status',
      generatedAt: '2026-11-23T09:00:00.000Z',
      issues: [
        {
          id: ID,
          firm: 'C00012',
          status: 'open',
          statusAt: '2026-11-23T08:00:00.000Z',
          replies: [
            { id: 'c1', text: 'We are sending a replacement', at: '2026-11-23T08:30:00.000Z' },
          ],
        },
      ],
      unknown: [],
    };
    expect(OrderIssueStatusAnswer.safeParse(answer).success).toBe(true);
    const withAuthor = structuredClone(answer) as {
      issues: { replies: Record<string, unknown>[] }[];
    };
    withAuthor.issues[0]!.replies[0]!['by'] = 'Back office';
    expect(OrderIssueStatusAnswer.safeParse(withAuthor).success).toBe(false);
    const withNote = structuredClone(answer) as { issues: Record<string, unknown>[] };
    withNote.issues[0]!['closingNote'] = 'internal';
    expect(OrderIssueStatusAnswer.safeParse(withNote).success).toBe(false);
    expect(stockKeysIn(answer)).toEqual([]);
  });
  it('the partner-facing issue carries replies as text and time only', () => {
    const issue = {
      id: ID,
      ref: orderIssueRef(ID),
      orderId: ORDER,
      orderRef: 'MG-00000000',
      type: 'other',
      note: null,
      photoCount: 0,
      status: 'closed',
      handover: 'received',
      raisedBy: 'Partner One',
      createdAt: '2026-11-23T08:00:00.000Z',
      updatedAt: '2026-11-23T09:00:00.000Z',
      replies: [{ text: 'Done', at: '2026-11-23T09:00:00.000Z' }],
    };
    expect(OrderIssue.safeParse(issue).success).toBe(true);
    expect(
      OrderIssue.safeParse({ ...issue, replies: [{ text: 'Done', at: issue.updatedAt, by: 'X' }] })
        .success,
    ).toBe(false);
  });
});

describe('issue notices and usage', () => {
  it('issue is an in-app notice for order viewers, only while ordering is on, never priced', () => {
    expect(IN_APP_ONLY_KINDS).toContain('issue');
    expect(MESSAGE_KINDS).not.toContain('issue');
    expect(NOTIFICATION_PERMISSION.issue).toBe('orders.view');
    expect(NOTIFICATION_PRICE_BEARING.issue).toBe(false);
    for (const r of Role.options) expect(kindsFor(r, { deliveries: true })).not.toContain('issue');
    expect(
      Role.options.filter((r) =>
        kindsFor(r, { deliveries: false, ordering: true }).includes('issue'),
      ),
    ).toEqual(['owner', 'purchaser']);
  });
  it('the words name the order only, never the reply text', () => {
    const reply = notificationText({ kind: 'issue', orderRef: 'MG-1A2B3C4D', issueEvent: 'reply' });
    expect(reply.title).toBe('GroNext replied about order MG-1A2B3C4D');
    const closed = notificationText({
      kind: 'issue',
      orderRef: 'MG-1A2B3C4D',
      issueEvent: 'closed',
    });
    expect(closed.title).toBe('Your request for help on order MG-1A2B3C4D is closed');
    for (const t of [reply, closed]) expect(`${t.title} ${t.body}`).not.toMatch(/₹|\d{3,}\.\d\d/);
  });
  it('issue_raised is a server event with the type and the photo count only', () => {
    expect(SERVER_EVENT_KINDS).toContain('issue_raised');
    expect(usagePropsOk('issue_raised', { type: 'damaged_item', photos: 2 })).toBe(true);
    expect(usagePropsOk('issue_raised', { type: 'damaged_item', photos: 5 })).toBe(false);
    expect(usagePropsOk('issue_raised', { type: 'damaged_item', photos: 0, note: 'x' })).toBe(
      false,
    );
  });
});
