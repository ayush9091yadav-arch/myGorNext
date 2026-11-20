import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Typing only: migrations/*.sql are the source of truth (RLS, grants, checks, triggers live there).
// The otp schema and audit.alert are not mirrored: runtime code reaches otp only through functions.
const auth = pgSchema('auth');
const provisioning = pgSchema('provisioning');

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const core = pgSchema('core');
const dealer = pgSchema('dealer');
const audit = pgSchema('audit');

export const person = auth.table('person', {
  id: uuid('id').primaryKey().defaultRandom(),
  mobile: text('mobile').notNull().unique(),
  displayName: text('display_name').notNull(),
  status: text('status', { enum: ['active', 'blocked'] }).notNull(),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  extRef: text('ext_ref').unique(),
  email: text('email'),
  provisionSeq: bigint('provision_seq', { mode: 'number' }).notNull().default(0),
  loginNotBefore: timestamp('login_not_before', { withTimezone: true }),
  privacyVersion: text('privacy_version'),
  privacyAcceptedAt: timestamp('privacy_accepted_at', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
});

export const firm = core.table('firm', {
  id: uuid('id').primaryKey().defaultRandom(),
  cardCode: text('card_code').notNull().unique(),
  name: text('name').notNull(),
  groupKey: text('group_key').notNull(),
  active: boolean('active').notNull().default(false),
});

export const membership = auth.table(
  'membership',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    role: text('role', { enum: ['owner', 'accounts', 'purchaser', 'viewer'] }).notNull(),
    status: text('status', { enum: ['active', 'blocked'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.firmId] })],
);

export const creditSnapshot = dealer.table('credit_snapshot', {
  firmId: uuid('firm_id')
    .primaryKey()
    .references(() => firm.id),
  outstanding: numeric('outstanding', { precision: 14, scale: 2 }).notNull(),
  overdue: numeric('overdue', { precision: 14, scale: 2 }).notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

// Plan 3 account data (migration 017). Document codes: IN, CN, GR, RCT, JE, PS, DT.
const DOC_CODES = ['IN', 'CN', 'GR', 'RCT', 'JE', 'PS', 'DT'] as const;
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });

export const account = dealer.table('account', {
  firmId: uuid('firm_id')
    .primaryKey()
    .references(() => firm.id),
  cardName: text('card_name').notNull(),
  /** The partner's CardCode, written by the sync from core.firm (migration 018). */
  cardCode: text('card_code').notNull().default(''),
  gstin: text('gstin'),
  windowStart: date('window_start').notNull(),
  opening: money('opening').notNull(),
  sapBalance: money('sap_balance').notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

export const ledgerLine = dealer.table(
  'ledger_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    seq: integer('seq').notNull(),
    postedOn: date('posted_on').notNull(),
    code: text('code', { enum: DOC_CODES }),
    number: text('number').notNull(),
    narration: text('narration').notNull(),
    debit: money('debit').notNull(),
    credit: money('credit').notNull(),
    balance: money('balance').notNull(),
    cancelled: boolean('cancelled').notNull(),
  },
  (t) => [
    unique().on(t.firmId, t.seq),
    index('ledger_line_firm_posted_idx').on(t.firmId, t.postedOn, t.seq),
  ],
);

export const openItem = dealer.table('open_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  firmId: uuid('firm_id')
    .notNull()
    .references(() => firm.id),
  kind: text('kind', { enum: ['document', 'cheque'] }).notNull(),
  code: text('code', { enum: DOC_CODES }),
  number: text('number').notNull(),
  postedOn: date('posted_on').notNull(),
  dueOn: date('due_on'),
  amount: money('amount').notNull(),
  open: money('open').notNull(),
  chequeNumber: text('cheque_number'),
  chequeBank: text('cheque_bank'),
  chequeDate: date('cheque_date'),
  seq: integer('seq').notNull(),
});

/** sapType / docEntry are internal SAP keys: the API must never select them. */
export const document = dealer.table(
  'document',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    code: text('code', { enum: ['IN', 'CN', 'GR'] }).notNull(),
    sapType: smallint('sap_type').notNull(),
    docEntry: integer('doc_entry').notNull(),
    number: text('number').notNull(),
    docDate: date('doc_date').notNull(),
    dueOn: date('due_on'),
    total: money('total').notNull(),
    cancelled: boolean('cancelled').notNull(),
  },
  (t) => [
    unique().on(t.firmId, t.sapType, t.docEntry),
    unique().on(t.id, t.firmId),
    index('document_firm_date_idx').on(t.firmId, t.docDate.desc()),
  ],
);

/** The composite FK binds a PDF to its document's own firm. */
export const documentPdf = dealer.table(
  'document_pdf',
  {
    documentId: uuid('document_id').primaryKey(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    bytes: bytea('bytes').notNull(),
    sha256: text('sha256').notNull(),
    sourceKey: text('source_key').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.documentId, t.firmId],
      foreignColumns: [document.id, document.firmId],
    }).onDelete('cascade'),
  ],
);

export const auditEvent = audit.table('event', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actorPersonId: uuid('actor_person_id'),
  firmId: uuid('firm_id'),
  action: text('action').notNull(),
  detail: jsonb('detail').notNull().default({}),
  requestId: text('request_id'),
});

export const trustedDevice = auth.table(
  'trusted_device',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull().unique(),
    label: text('label').notNull(),
    uaFamily: text('ua_family').notNull(),
    city: text('city'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (t) => [index('trusted_device_person').on(t.personId, t.lastUsedAt)],
);

export const loginControl = auth.table('login_control', {
  id: integer('id').primaryKey(),
  otpPausedUntil: timestamp('otp_paused_until', { withTimezone: true }),
  pauseReason: text('pause_reason'),
});

export const messageOutbox = auth.table('message_outbox', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  kind: text('kind', { enum: ['login_alert', 'provisioning_notice'] }).notNull(),
  personId: uuid('person_id'),
  params: jsonb('params').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
});

export const provisioningEvent = provisioning.table('event', {
  eventId: text('event_id').primaryKey(),
  keyId: text('key_id').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  type: text('type').notNull(),
  personRef: text('person_ref'),
  outcome: text('outcome', {
    enum: ['applied', 'held', 'quarantined', 'rejected', 'duplicate'],
  }).notNull(),
  reason: text('reason'),
});

export const heldChange = provisioning.table('held_change', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  personRef: text('person_ref').notNull(),
  change: jsonb('change').notNull(),
  applyAfter: timestamp('apply_after', { withTimezone: true }).notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
});

export const quarantine = provisioning.table('quarantine', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  eventId: text('event_id'),
  reason: text('reason').notNull(),
  body: jsonb('body').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
