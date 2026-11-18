import {
  bigserial,
  boolean,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// Typing only: migrations/001_core.sql is the source of truth (RLS, grants, checks, triggers live there).
const auth = pgSchema('auth');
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
  creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }),
  outstanding: numeric('outstanding', { precision: 14, scale: 2 }),
  overdue: numeric('overdue', { precision: 14, scale: 2 }),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

export const auditEvent = audit.table('event', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actorPersonId: uuid('actor_person_id'),
  firmId: uuid('firm_id'),
  action: text('action').notNull(),
  detail: jsonb('detail').notNull().default({}),
  requestId: text('request_id'),
});
