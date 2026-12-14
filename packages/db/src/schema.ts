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
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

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
  /** Migration 076 (Ruling 504): set when the person's login was erased; never cleared. */
  erasedAt: timestamp('erased_at', { withTimezone: true }),
  /** Migration 095 (owner 08-12-2026): 'store' or 'brand' (a brand login, no store); never changes. */
  kind: text('kind', { enum: ['store', 'brand'] })
    .notNull()
    .default('store'),
  /** Migration 095: a brand login's last day (IST); null = no end. Store people: always null. */
  validUntil: date('valid_until'),
});

/** Migration 095: the brand codes (catalogue.brand.code) a brand login may see. */
export const brandScope = auth.table(
  'brand_scope',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    brandCode: text('brand_code').notNull(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.brandCode] })],
);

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
  /** Ledger balance up to IST today and the Outstanding tie (migration 024, Ruling 99). */
  ledgerToday: money('ledger_today'),
  osTies: boolean('os_ties'),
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
    /** Dispatch facts from the invoice (migration 024, Ruling 93); checked against LR_NUMBER. */
    lrNumber: text('lr_number'),
    lrDate: date('lr_date'),
    /** Dispatch details from the invoice (migration 037, Ruling 345); checked references only. */
    transporter: text('transporter'),
    ownVehicle: boolean('own_vehicle').notNull().default(false),
    vehicleNumber: text('vehicle_number'),
    ewayBillNumber: text('eway_bill_number'),
    ewayBillDate: date('eway_bill_date'),
    /** Totals from SAP (migration 036, Ruling 346); null on rows stored before 036. */
    taxable: money('taxable'),
    discount: money('discount'),
    otherCharges: money('other_charges'),
    cgst: money('cgst'),
    sgst: money('sgst'),
    igst: money('igst'),
    roundOff: money('round_off'),
    /** The CRD1 ship-to address the document names (migration 038, Ruling 351). */
    shipToName: text('ship_to_name'),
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
    /** Ruling 293: the manifest's `uploaded_at` of the published copy (null before 031). */
    sourceUploadedAt: text('source_uploaded_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.documentId, t.firmId],
      foreignColumns: [document.id, document.firmId],
    }).onDelete('cascade'),
  ],
);

/**
 * A document's product lines (migration 036, Ruling 346): item, quantity, rate, discount, taxable
 * value and GST. Never a serial, warehouse, stock, cost or remark. Forced RLS; composite FK.
 */
export const documentLine = dealer.table(
  'document_line',
  {
    documentId: uuid('document_id').notNull(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    lineNo: integer('line_no').notNull(),
    itemCode: text('item_code'),
    itemName: text('item_name').notNull(),
    /** Units billed (SAP INV1/RIN1.Quantity); never named like a stock figure (decision 104). */
    units: numeric('units', { precision: 14, scale: 3 }).notNull(),
    rate: money('rate').notNull(),
    discountPct: numeric('discount_pct', { precision: 6, scale: 2 }).notNull().default('0'),
    taxable: money('taxable').notNull(),
    gstPct: numeric('gst_pct', { precision: 5, scale: 2 }).notNull(),
    gstAmount: money('gst_amount').notNull(),
    lineTotal: money('line_total').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.lineNo] }),
    index('document_line_firm_idx').on(t.firmId),
    foreignKey({
      columns: [t.documentId, t.firmId],
      foreignColumns: [document.id, document.firmId],
    }).onDelete('cascade'),
  ],
);

/**
 * Delivery states reported by Sales Connect (migration 024, Ruling 94): only out_for_delivery and
 * delivered; delivered always has a date. The composite FK binds a state to its document's firm.
 */
export const deliveryState = dealer.table(
  'delivery_state',
  {
    documentId: uuid('document_id').primaryKey(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    state: text('state', { enum: ['out_for_delivery', 'delivered'] }).notNull(),
    stateOn: date('state_on'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.documentId, t.firmId],
      foreignColumns: [document.id, document.firmId],
    }).onDelete('cascade'),
  ],
);

/** Change-probe fingerprint per firm (migration 024, Ruling 95); portal_sync only. */
export const accountSyncState = core.table('account_sync_state', {
  firmId: uuid('firm_id')
    .primaryKey()
    .references(() => firm.id),
  fingerprint: text('fingerprint').notNull(),
  probedAt: timestamp('probed_at', { withTimezone: true }).notNull(),
  fullAt: timestamp('full_at', { withTimezone: true }).notNull(),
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
    bannerSeenAt: timestamp('banner_seen_at', { withTimezone: true }),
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

// ---- Plan 6 catalogue (migration 019): the same for every partner, no firm, no RLS.
const catalogue = pgSchema('catalogue');

export const catalogueBrand = catalogue.table('brand', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
});

export const catalogueItemGroup = catalogue.table('item_group', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  category: text('category', { enum: ['IT', 'CE', 'SDA', 'OTHER'] }).notNull(),
});

/** nlcInclGst = the GST-inclusive partner NLC; 0 = price on request. No stock column exists. */
export const catalogueItem = catalogue.table(
  'item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    model: text('model'),
    partNo: text('part_no'),
    warranty: text('warranty'),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => catalogueBrand.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => catalogueItemGroup.id),
    createdOn: date('created_on').notNull(),
    nlcInclGst: money('nlc_incl_gst').notNull(),
    nlcFrom: date('nlc_from'),
    /** Normalised search text; trigram GIN index item_search_trgm_idx (migration only). */
    search: text('search').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    /** Ruling 281: the item's own IT / CE / SDA (null only for a row stored before 030's backfill). */
    category: text('category', { enum: ['IT', 'CE', 'SDA'] }),
    /** Ruling 415 (migration 054): key specs read from the item name by the sync. */
    specs: jsonb('specs'),
    /** Migration 089: HP product content from the catalogue feed's optional `hp` object. */
    hp: jsonb('hp'),
  },
  (t) => [
    index('item_group_created_idx').on(t.groupId, t.createdOn.desc()),
    index('item_brand_idx').on(t.brandId),
    index('item_created_idx').on(t.createdOn.desc()),
  ],
);

export const cataloguePhoto = catalogue.table(
  'photo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => catalogueItem.id, { onDelete: 'cascade' }),
    ord: smallint('ord').notNull(),
    /** sha-256 (hex) of the source bytes; with sourceRef, decides whether to re-encode. */
    sha256: text('sha256').notNull(),
    /** The feed's photo reference (migration 020); null = unknown, re-encoded next run. */
    sourceRef: text('source_ref'),
    fullWebp: bytea('full_webp').notNull(),
    thumbWebp: bytea('thumb_webp').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** Ruling 433 (migration 063): the share of the edge that is white; null = not measured. */
    whiteEdge: real('white_edge'),
    /** Ruling 433 (migration 063): the card picture trimmed to the product (white-edged only). */
    trimThumbWebp: bytea('trim_thumb_webp'),
    /** Ruling 433 (migration 063): computed (800 px short side, white edge 0.98); never written. */
    good: boolean('good').generatedAlwaysAs(
      sql`COALESCE(least(width, height) >= 800 AND white_edge >= 0.98, false)`,
    ),
  },
  // DEFERRABLE INITIALLY DEFERRED in SQL (migration 021); drizzle cannot express that.
  (t) => [unique().on(t.itemId, t.ord)],
);

export const catalogueSyncState = catalogue.table('sync_state', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  items: integer('items').notNull(),
});

/** Zero-result searches, normalised text only (no person or firm). */
export const catalogueSearchMiss = catalogue.table(
  'search_miss',
  {
    day: date('day').notNull(),
    query: text('query').notNull(),
    count: integer('count').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.day, t.query] })],
);

// ---- Ruling 408 product badges (migration 051): codes, ranks and times only.

/** The worker's own SAP aggregate (units over 30 days, distinct firms); the API cannot read it. */
export const catalogueItemSales = catalogue.table('item_sales', {
  itemCode: text('item_code').primaryKey(),
  units: numeric('units', { precision: 14, scale: 3 }).notNull(),
  buyers: integer('buyers').notNull(),
});

export const catalogueSalesState = catalogue.table('sales_state', {
  id: boolean('id').primaryKey().default(true),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull(),
  since: date('since').notNull(),
  items: integer('items').notNull(),
});

/** Bestsellers: rank within the item group (1 = most units). */
export const catalogueBestseller = catalogue.table('bestseller', {
  itemCode: text('item_code').primaryKey(),
  groupRank: integer('group_rank').notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull(),
});

/** When an item code left the catalogue and when it came back ("Back in stock"). */
export const catalogueItemPresence = catalogue.table('item_presence', {
  code: text('code').primaryKey(),
  goneAt: timestamp('gone_at', { withTimezone: true }),
  backAt: timestamp('back_at', { withTimezone: true }),
});

// ---- Plan 7 offers and bundles (migration 022): shown-to-partners only, joined by code.

export const catalogueOffer = catalogue.table(
  'offer',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    brandCode: text('brand_code').notNull(),
    category: text('category', { enum: ['IT', 'CE', 'SDA'] }).notNull(),
    title: text('title').notNull(),
    offerType: text('offer_type', {
      enum: ['card_cashback', 'upi_cashback', 'emi', 'exchange', 'other'],
    }).notNull(),
    audience: text('audience', { enum: ['customers', 'partners'] }).notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),
    partnerNote: text('partner_note'),
  },
  (t) => [index('offer_brand_idx').on(t.brandCode), index('offer_valid_to_idx').on(t.validTo)],
);

export const catalogueOfferLine = catalogue.table(
  'offer_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => catalogueOffer.id, { onDelete: 'cascade' }),
    ord: smallint('ord').notNull(),
    appliesTo: text('applies_to', { enum: ['items', 'group', 'brand'] }).notNull(),
    groupCode: text('group_code'),
    upiCashback: money('upi_cashback'),
    upiNote: text('upi_note'),
    cardCashback: money('card_cashback'),
    cardCashbackPct: numeric('card_cashback_pct', { precision: 5, scale: 2 }),
    cardLabel: text('card_label'),
    // 094: the store's own cost of a finance line ("Your cost"); null = none sent.
    dbdPct: numeric('dbd_pct', { precision: 5, scale: 2 }),
    emiType: text('emi_type', { enum: ['no_cost', 'low_cost'] }),
    emiTenures: text('emi_tenures'),
    banks: text('banks'),
    minBill: money('min_bill'),
    slabCashback: money('slab_cashback'),
    maxAmount: money('max_amount'),
    benefitText: text('benefit_text'),
    lineFrom: date('line_from'),
    lineTo: date('line_to'),
    // 064: a line the customer explainer and share card never show (owner 28-11-2026).
    partnerOnly: boolean('partner_only').notNull().default(false),
    // 084: the line is limited to the stores in offer_line_store.
    selectedOnly: boolean('selected_only').notNull().default(false),
  },
  (t) => [unique().on(t.offerId, t.ord), index('offer_line_group_idx').on(t.groupCode)],
);

export const catalogueOfferLineItem = catalogue.table(
  'offer_line_item',
  {
    lineId: uuid('line_id')
      .notNull()
      .references(() => catalogueOfferLine.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lineId, t.itemCode] }),
    index('offer_line_item_code_idx').on(t.itemCode),
  ],
);

/** 084: the stores (card codes) a line is limited to; a line with no row here is for every store. */
export const catalogueOfferLineStore = catalogue.table(
  'offer_line_store',
  {
    lineId: uuid('line_id')
      .notNull()
      .references(() => catalogueOfferLine.id, { onDelete: 'cascade' }),
    cardCode: text('card_code').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lineId, t.cardCode] }),
    index('offer_line_store_code_idx').on(t.cardCode),
  ],
);

/** A main item with add-ons; no price is stored (the bundle price is the main item's NLC). */
export const catalogueBundle = catalogue.table(
  'bundle',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    mainItemCode: text('main_item_code').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
  },
  (t) => [index('bundle_main_item_idx').on(t.mainItemCode)],
);

/** Add-ons by name and units only (never a price, never a stock-like key). */
export const catalogueBundleAddOn = catalogue.table(
  'bundle_add_on',
  {
    bundleId: uuid('bundle_id')
      .notNull()
      .references(() => catalogueBundle.id, { onDelete: 'cascade' }),
    ord: smallint('ord').notNull(),
    itemCode: text('item_code').notNull(),
    name: text('name').notNull(),
    units: smallint('units').notNull(),
    /** Ruling 279: the feed's IT / CE / SDA / OTHER, or null when the feed did not send it. */
    category: text('category'),
  },
  (t) => [primaryKey({ columns: [t.bundleId, t.ord] })],
);

/** The last good SC pickup feed, one row (migration 047, Ruling 402). */
export const cataloguePickupSettings = catalogue.table('pickup_settings', {
  id: smallint('id').primaryKey().default(1),
  doc: jsonb('doc').notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

export const catalogueOfferSyncState = catalogue.table('offer_sync_state', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  offers: integer('offers').notNull(),
  bundles: integer('bundles').notNull(),
});

/** "Frequently bought together" (migration 059): an item's partners, best first. Codes only. */
export const catalogueItemAffinity = catalogue.table(
  'item_affinity',
  {
    itemCode: text('item_code').notNull(),
    rank: smallint('rank').notNull(),
    withCode: text('with_code').notNull(),
    confidence: numeric('confidence', { precision: 6, scale: 4 }).notNull(),
    lift: numeric('lift', { precision: 12, scale: 4 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemCode, t.rank] }), unique().on(t.itemCode, t.withCode)],
);

/** An item group's partner groups, best first (the fallback when an item has little data). */
export const catalogueGroupAffinity = catalogue.table(
  'group_affinity',
  {
    groupCode: text('group_code').notNull(),
    rank: smallint('rank').notNull(),
    withGroup: text('with_group').notNull(),
    confidence: numeric('confidence', { precision: 6, scale: 4 }).notNull(),
    lift: numeric('lift', { precision: 12, scale: 4 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupCode, t.rank] }), unique().on(t.groupCode, t.withGroup)],
);

/** Per item group, its most bought items, best first. */
export const catalogueGroupTop = catalogue.table(
  'group_top',
  {
    groupCode: text('group_code').notNull(),
    rank: smallint('rank').notNull(),
    itemCode: text('item_code').notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupCode, t.rank] }), unique().on(t.groupCode, t.itemCode)],
);

export const catalogueAffinitySyncState = catalogue.table('affinity_sync_state', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }),
  items: integer('items').notNull(),
  groups: integer('groups').notNull(),
});

/** Prices served to a firm per IST day: an audit log only (Ruling 114). Forced RLS on app.dealer_id. */
export const priceView = dealer.table(
  'price_view',
  {
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => catalogueItem.id, { onDelete: 'cascade' }),
    viewedOn: date('viewed_on').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.firmId, t.itemId, t.viewedOn] }),
    index('price_view_firm_day_idx').on(t.firmId, t.viewedOn),
  ],
);

/** Item codes from the firm's own invoices, last invoice date only. Forced RLS on app.dealer_id. */
export const boughtItem = dealer.table(
  'bought_item',
  {
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    itemCode: text('item_code').notNull(),
    lastOn: date('last_on').notNull(),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.itemCode] })],
);

/** The SC-6 team feed per firm (migration 023): names only, never a phone. Forced RLS. */
export const teamContact = dealer.table('team_contact', {
  firmId: uuid('firm_id')
    .primaryKey()
    .references(() => firm.id),
  territory: text('territory'),
  buys: text('buys').array().notNull(),
  salesPerson: text('sales_person'),
  hasMap: boolean('has_map').notNull(),
  ownerIt: text('owner_it'),
  ownerCe: text('owner_ce'),
  ownerSda: text('owner_sda'),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

/** "Report a problem" and its push outbox (migration 023). Forced RLS on app.dealer_id. */
export const partnerIssue = dealer.table(
  'partner_issue',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    type: text('type').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    statusAt: timestamp('status_at', { withTimezone: true }).notNull().defaultNow(),
    pushState: text('push_state').notNull().default('pending'),
    pushTries: integer('push_tries').notNull().default(0),
    nextPushAt: timestamp('next_push_at', { withTimezone: true }).notNull().defaultNow(),
    pushedAt: timestamp('pushed_at', { withTimezone: true }),
    scName: text('sc_name'),
  },
  (t) => [index('partner_issue_person_idx').on(t.firmId, t.personId, t.createdAt)],
);

/** Notifications per firm (migration 025, Rulings 186-189). Forced RLS; structured fields only. */
export const notification = dealer.table(
  'notification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    kind: text('kind').notNull(),
    eventKey: text('event_key').notNull(),
    docId: uuid('doc_id'),
    docCode: text('doc_code'),
    docNumber: text('doc_number'),
    docDate: date('doc_date'),
    ref: text('ref'),
    brand: text('brand'),
    name: text('name'),
    category: text('category'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    fannedOut: boolean('fanned_out').notNull().default(false),
    // 028 (Ruling 259): the order notices.
    orderId: uuid('order_id'),
    orderState: text('order_state'),
    // 060 (Ruling 405): a reply to, or the closing of, a request for help on an order.
    issueId: uuid('issue_id'),
    issueEvent: text('issue_event'),
    // 085: a scheme notice's event (new, reward, confirmed, ending).
    schemeEvent: text('scheme_event'),
    // 080: a broadcast's text, where a tap opens, and which settings row governs it.
    body: text('body'),
    opens: text('opens'),
    broadcastType: text('broadcast_type'),
  },
  (t) => [
    unique().on(t.firmId, t.eventKey),
    index('notification_firm_created_idx').on(t.firmId, t.createdAt),
  ],
);

/** Read marks per person (migration 025). Forced RLS. */
export const notificationRead = dealer.table(
  'notification_read',
  {
    notificationId: uuid('notification_id').notNull(),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.notificationId, t.personId] })],
);

/** Message alert settings per person and firm (migration 025, Ruling 192). Forced RLS. */
export const notifyPref = dealer.table(
  'notify_pref',
  {
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    enabled: text('enabled').array().notNull(),
    quietFrom: smallint('quiet_from'),
    quietTo: smallint('quiet_to'),
    // Ruling 457 (migration 067): "Show amounts in notifications"; a switch, never an amount.
    pushAmounts: boolean('push_amounts').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.personId] })],
);

/** The message outbox (migration 025, Rulings 190-194); portal_sync only. */
export const notifyMessage = core.table('notify_message', {
  id: uuid('id').primaryKey().defaultRandom(),
  notificationId: uuid('notification_id').notNull(),
  firmId: uuid('firm_id')
    .notNull()
    .references(() => firm.id),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  channel: text('channel', { enum: ['whatsapp', 'email', 'push'] }).notNull(),
  state: text('state').notNull().default('pending'),
  reason: text('reason'),
  marketing: boolean('marketing').notNull(),
  tries: integer('tries').notNull().default(0),
  nextAt: timestamp('next_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  /** Plan 15 (Ruling 321): subscription id -> when that device got it (push only). */
  delivered: jsonb('delivered').$type<Record<string, string>>().notNull().default({}),
});

/**
 * One push subscription per trusted device (migration 065, Rulings 311, 328). The API may insert
 * and delete and read ids and the hash only (column grants); the worker reads and deletes.
 */
export const pushSubscription = auth.table('push_subscription', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().unique(),
  platform: text('platform', { enum: ['ios', 'android', 'web'] }).notNull(),
  tokenHash: bytea('token_hash').notNull().unique(),
  deviceToken: text('device_token'),
  endpoint: text('endpoint'),
  p256dh: text('p256dh'),
  authKey: text('auth_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The worker's push heartbeat (migration 065, Ruling 314). */
export const pushChannel = core.table('push_channel', {
  channel: text('channel', { enum: ['app', 'web'] }).primaryKey(),
  mode: text('mode', { enum: ['off', 'fake', 'live'] }).notNull(),
  publicKey: text('public_key'),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
});

/** Numbers that sent STOP to the notification number (migration 025, Ruling 193). */
export const waStop = core.table('wa_stop', {
  mobile: text('mobile').primaryKey(),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }).notNull(),
});

/**
 * STOPs of erased people, by a keyed hash of the number (migration 077, Ruling 504 note): the
 * opt-out keeps working without the number. Read and written by database functions only.
 */
export const waStopErased = core.table('wa_stop_erased', {
  mobileHmac: bytea('mobile_hmac').primaryKey(),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }).notNull(),
});

/** The last STOP or START applied per number, kept 8 days (migration 026, Ruling 199). */
export const waKeywordSeen = core.table('wa_keyword_seen', {
  mobile: text('mobile').primaryKey(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------- plan 13: ordering (028)

const firmRef = () =>
  uuid('firm_id')
    .notNull()
    .references(() => firm.id);
const ts = (name: string) => timestamp(name, { withTimezone: true });

/** One cart per person per firm (migration 028, Ruling 242). Forced RLS. */
export const cart = dealer.table(
  'cart',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(1),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.firmId, t.personId), unique().on(t.id, t.firmId)],
);

/** Cart lines by item code (migration 028, Rulings 243-246). Forced RLS. */
export const cartLine = dealer.table(
  'cart_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cartId: uuid('cart_id').notNull(),
    firmId: firmRef(),
    itemCode: text('item_code').notNull(),
    units: smallint('units').notNull(),
    priceAtAdd: numeric('price_at_add', { precision: 14, scale: 2 }),
    addedAt: ts('added_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.cartId, t.itemCode),
    foreignKey({ columns: [t.cartId, t.firmId], foreignColumns: [cart.id, cart.firmId] }).onDelete(
      'cascade',
    ),
  ],
);

/** The Wish List, per person per firm (migration 044, Ruling 400). Forced RLS. */
export const wishItem = dealer.table(
  'wish_item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name').notNull(),
    brand: text('brand').notNull().default(''),
    addedAt: ts('added_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.firmId, t.personId, t.itemCode)],
);

/** "Saved for later" under the cart, per person per firm (migration 044, Ruling 400). Forced RLS. */
export const savedLine = dealer.table(
  'saved_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name').notNull(),
    brand: text('brand').notNull().default(''),
    units: smallint('units').notNull(),
    savedAt: ts('saved_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.firmId, t.personId, t.itemCode)],
);

/** Recently viewed products and item groups, per person per firm (migration 055, Ruling 406). Forced RLS. */
export const recentView = dealer.table(
  'recent_view',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    ref: text('ref').notNull(),
    viewedAt: ts('viewed_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.firmId, t.personId, t.kind, t.ref),
    index('recent_view_person_idx').on(t.firmId, t.personId, t.kind, t.viewedAt.desc()),
  ],
);

/** The person's own searches, per firm (migration 055, Ruling 406). Forced RLS. */
export const searchHistory = dealer.table(
  'search_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    q: text('q').notNull(),
    searchedAt: ts('searched_at').notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.firmId, t.personId, t.q),
    index('search_history_person_idx').on(t.firmId, t.personId, t.searchedAt.desc()),
  ],
);

/** SAP ship-to addresses (migration 028, Ruling 247; up to 7 lines, migration 035, Ruling 341). Forced RLS. */
export const shipTo = dealer.table(
  'ship_to',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    sapAddress: text('sap_address').notNull(),
    lines: text('lines').array().notNull(),
    isDefault: boolean('is_default').notNull().default(false),
  },
  (t) => [unique().on(t.firmId, t.sapAddress)],
);

/** Order requests (migration 028, Rulings 248-257). Forced RLS. */
export const orderRequest = dealer.table(
  'order_request',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    role: text('role').notNull(),
    payloadHash: text('payload_hash').notNull(),
    units: integer('units').notNull(),
    lineCount: smallint('line_count').notNull(),
    totalInclGst: numeric('total_incl_gst', { precision: 14, scale: 2 }).notNull(),
    // Null for a self-pickup order (migration 047, Ruling 402).
    shipToAddress: text('ship_to_address'),
    shipToLines: text('ship_to_lines').array().notNull(),
    remarks: text('remarks'),
    partnerRef: text('partner_ref'),
    confirmedByCode: boolean('confirmed_by_code').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    state: text('state').notNull().default('received'),
    stateAt: ts('state_at').notNull().defaultNow(),
    pushState: text('push_state').notNull().default('pending'),
    pushTries: integer('push_tries').notNull().default(0),
    nextPushAt: ts('next_push_at').notNull().defaultNow(),
    pushedAt: ts('pushed_at'),
    scName: text('sc_name'),
    statusCheckedAt: ts('status_checked_at'),
    // Ruling 402 (migration 047): delivery or self-pickup, the booking, who collects, and where
    // the pickup stands (Sales Connect's, written by the worker).
    fulfilment: text('fulfilment', { enum: ['delivery', 'pickup'] })
      .notNull()
      .default('delivery'),
    pickupBranch: text('pickup_branch'),
    pickupBranchName: text('pickup_branch_name'),
    pickupDate: date('pickup_date'),
    pickupSlot: text('pickup_slot'),
    pickupSlotLabel: text('pickup_slot_label'),
    collectorName: text('collector_name'),
    collectorPhone: text('collector_phone'),
    collectorVehicle: text('collector_vehicle'),
    pickupState: text('pickup_state', { enum: ['booked', 'ready', 'collected'] }),
    pickupStateAt: ts('pickup_state_at'),
  },
  (t) => [
    unique().on(t.firmId, t.personId, t.payloadHash),
    unique().on(t.id, t.firmId),
    index('order_request_firm_idx').on(t.firmId, t.createdAt),
  ],
);

/** The lines as sent (migration 028). Forced RLS. */
export const orderLine = dealer.table(
  'order_line',
  {
    orderId: uuid('order_id').notNull(),
    firmId: firmRef(),
    lineNo: smallint('line_no').notNull(),
    itemCode: text('item_code').notNull(),
    itemName: text('item_name').notNull(),
    brand: text('brand').notNull(),
    category: text('category').notNull(),
    units: smallint('units').notNull(),
    unitPriceInclGst: numeric('unit_price_incl_gst', { precision: 14, scale: 2 }).notNull(),
    bundleCode: text('bundle_code'),
    addOns: jsonb('add_ons'),
    outcome: text('outcome').notNull().default('pending'),
    approvedUnits: smallint('approved_units'),
    approvedUnitPrice: numeric('approved_unit_price', { precision: 14, scale: 2 }),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.lineNo] })],
);

/** The past steps of an order (migration 028). Forced RLS. */
export const orderEvent = dealer.table(
  'order_event',
  {
    orderId: uuid('order_id').notNull(),
    firmId: firmRef(),
    state: text('state').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.state, t.at] })],
);

/** The SAP invoices of an order (migration 028). Forced RLS. */
export const orderInvoice = dealer.table(
  'order_invoice',
  {
    orderId: uuid('order_id').notNull(),
    firmId: firmRef(),
    docNum: text('doc_num').notNull(),
    docDate: date('doc_date').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.docNum] })],
);

/** Cancel / change requests (migration 028, Ruling 257). Forced RLS. */
export const orderChange = dealer.table('order_change', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  firmId: firmRef(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  role: text('role').notNull(),
  type: text('type').notNull(),
  body: text('body'),
  state: text('state').notNull().default('sent'),
  createdAt: ts('created_at').notNull().defaultNow(),
  pushState: text('push_state').notNull().default('pending'),
  pushTries: integer('push_tries').notNull().default(0),
  nextPushAt: ts('next_push_at').notNull().defaultNow(),
  pushedAt: ts('pushed_at'),
  scName: text('sc_name'),
});

/** "Help with this order" (migration 060, Ruling 405). Forced RLS; the push outbox too. */
export const orderIssue = dealer.table('order_issue', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  firmId: firmRef(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  role: text('role').notNull(),
  type: text('type').notNull(),
  body: text('body'),
  photoCount: smallint('photo_count').notNull().default(0),
  status: text('status').notNull().default('open'),
  statusAt: ts('status_at').notNull().defaultNow(),
  createdAt: ts('created_at').notNull().defaultNow(),
  pushState: text('push_state').notNull().default('pending'),
  pushTries: integer('push_tries').notNull().default(0),
  nextPushAt: ts('next_push_at').notNull().defaultNow(),
  pushedAt: ts('pushed_at'),
  scName: text('sc_name'),
  statusCheckedAt: ts('status_checked_at'),
});

/** An issue's photos until Sales Connect acknowledged it (migration 060). Forced RLS. */
export const orderIssuePhoto = dealer.table(
  'order_issue_photo',
  {
    issueId: uuid('issue_id').notNull(),
    firmId: firmRef(),
    n: smallint('n').notNull(),
    contentType: text('content_type').notNull(),
    bytes: bytea('bytes').notNull(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.n] })],
);

/** GroNext's replies marked for the partner (migration 060). Forced RLS. */
export const orderIssueReply = dealer.table(
  'order_issue_reply',
  {
    issueId: uuid('issue_id').notNull(),
    firmId: firmRef(),
    scId: text('sc_id').notNull(),
    body: text('body').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.scId] })],
);
// ---------------------------------------------------------------- Ruling 411: announcements (052)

/** The announcement bar's lines from SC-9 (migration 052). RLS: the firm's audience only. */
export const catalogueAnnouncement = catalogue.table('announcement', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  text: text('text').notNull(),
  priority: text('priority').notNull(),
  linkTarget: text('link_target'),
  linkRef: text('link_ref'),
  validFrom: date('valid_from').notNull(),
  validTill: date('valid_till').notNull(),
  publishedAt: ts('published_at').notNull(),
  audienceAll: boolean('audience_all').notNull(),
});

/** Which firms get an announcement not for every firm (migration 052). Forced RLS. */
export const announcementFirm = dealer.table(
  'announcement_firm',
  {
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => catalogueAnnouncement.id, { onDelete: 'cascade' }),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.firmId] })],
);

/** The ×, per person within the firm (migration 052). Forced RLS. */
export const announcementDismissal = dealer.table(
  'announcement_dismissal',
  {
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => catalogueAnnouncement.id, { onDelete: 'cascade' }),
    firmId: uuid('firm_id')
      .notNull()
      .references(() => firm.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    dismissedAt: ts('dismissed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.personId, t.firmId] })],
);

export const catalogueAnnouncementSyncState = catalogue.table('announcement_sync_state', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: ts('synced_at').notNull(),
  announcements: integer('announcements').notNull(),
});

/** GroNext Schemes from Sales Connect's Scheme Master (migrations 085-087). Shared, no firm, no RLS. */
export const catalogueScheme = catalogue.table('scheme', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  kind: text('kind', { enum: ['price_support', 'buy_x_get_y', 'target_slab'] }).notNull(),
  status: text('status', { enum: ['active', 'paused'] }).notNull(),
  brand: text('brand'),
  category: text('category'),
  validFrom: date('valid_from').notNull(),
  validTo: date('valid_to').notNull(),
  terms: text('terms')
    .array()
    .notNull()
    .default(sql`'{}'`),
  letterUrl: text('letter_url'),
  limitScope: text('limit_scope').notNull().default('none'),
  limitQty: integer('limit_qty'),
  limitCounts: text('limit_counts').notNull().default('units'),
});

export const catalogueSchemeSlab = catalogue.table(
  'scheme_slab',
  {
    schemeId: uuid('scheme_id')
      .notNull()
      .references(() => catalogueScheme.id, { onDelete: 'cascade' }),
    ord: smallint('ord').notNull(),
    fromQty: integer('from_qty'),
    toQty: integer('to_qty'),
    fromValue: numeric('from_value', { precision: 14, scale: 2 }),
    supportPerUnit: numeric('support_per_unit', { precision: 14, scale: 2 }),
    blockSize: integer('block_size'),
    freeQty: integer('free_qty'),
    freeItemCode: text('free_item_code'),
    freeItemName: text('free_item_name'),
    rewardOptions: text('reward_options')
      .array()
      .notNull()
      .default(sql`'{}'`),
    cnAmount: numeric('cn_amount', { precision: 14, scale: 2 }),
    rewardText: text('reward_text'),
  },
  (t) => [primaryKey({ columns: [t.schemeId, t.ord] })],
);

export const catalogueSchemeItem = catalogue.table(
  'scheme_item',
  {
    schemeId: uuid('scheme_id')
      .notNull()
      .references(() => catalogueScheme.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
  },
  (t) => [primaryKey({ columns: [t.schemeId, t.itemCode] })],
);

export const catalogueSchemeSyncState = catalogue.table('scheme_sync_state', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: ts('synced_at').notNull(),
  schemes: integer('schemes').notNull(),
  progress: integer('progress').notNull(),
});

/** GroNext's notification settings: the last good copy of the settings feed (migration 080). */
export const catalogueNotifySettings = catalogue.table('notify_settings', {
  id: boolean('id').primaryKey().default(true),
  syncedAt: ts('synced_at').notNull(),
  types: jsonb('types')
    .notNull()
    .default(sql`'{}'`),
  quietFrom: smallint('quiet_from'),
  quietTo: smallint('quiet_to'),
  broadcastDailyCap: smallint('broadcast_daily_cap').notNull().default(2),
});

/** One eligible (firm, scheme) with its counted progress (migration 085). Forced RLS. */
export const schemeProgress = dealer.table(
  'scheme_progress',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firmId: firmRef(),
    schemeId: uuid('scheme_id')
      .notNull()
      .references(() => catalogueScheme.id, { onDelete: 'cascade' }),
    units: integer('units').notNull().default(0),
    value: numeric('value', { precision: 16, scale: 2 }).notNull().default('0'),
    currentSlab: integer('current_slab'),
    nextGapUnits: integer('next_gap_units'),
    nextGapValue: numeric('next_gap_value', { precision: 16, scale: 2 }),
    blocksDone: integer('blocks_done').notNull().default(0),
    blocksWaitingChoice: integer('blocks_waiting_choice').notNull().default(0),
    earnedAmount: numeric('earned_amount', { precision: 16, scale: 2 }).notNull().default('0'),
    onHoldAmount: numeric('on_hold_amount', { precision: 16, scale: 2 }).notNull().default('0'),
    adjustedAmount: numeric('adjusted_amount', { precision: 16, scale: 2 }).notNull().default('0'),
    rewardChoice: text('reward_choice'),
    settled: boolean('settled').notNull().default(false),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [unique().on(t.firmId, t.schemeId)],
);

/** The tracking ledger of a scheme progress (migration 085). Forced RLS. */
export const schemeLine = dealer.table(
  'scheme_line',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    progressId: uuid('progress_id')
      .notNull()
      .references(() => schemeProgress.id, { onDelete: 'cascade' }),
    firmId: firmRef(),
    ord: integer('ord').notNull(),
    lineDate: date('line_date').notNull(),
    doc: text('doc').notNull(),
    units: integer('units').notNull(),
    effect: text('effect').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }),
  },
  (t) => [unique().on(t.progressId, t.ord)],
);

/** Scheme pop-ups already shown, per person within the firm (migration 085). Forced RLS. */
export const schemeSeen = dealer.table(
  'scheme_seen',
  {
    firmId: firmRef(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    schemeCode: text('scheme_code').notNull(),
    kind: text('kind').notNull(),
    seenAt: ts('seen_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.firmId, t.schemeCode, t.kind] })],
);

/**
 * "Delete my account" (migration 076, Rulings 501-510): one row per request, and the outbox of the
 * signed push to Sales Connect. Person-level (no dealer RLS); one open request per person.
 */
export const deletionRequest = auth.table('deletion_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  personRef: text('person_ref').notNull(),
  name: text('name').notNull(),
  mobileLast4: text('mobile_last4').notNull(),
  firms: jsonb('firms').notNull(),
  lastOwnerOf: text('last_owner_of')
    .array()
    .notNull()
    .default(sql`'{}'`),
  source: text('source', { enum: ['app', 'web'] }).notNull(),
  note: text('note'),
  status: text('status', {
    enum: ['requested', 'in_review', 'rejected', 'approved', 'cancelled'],
  })
    .notNull()
    .default('requested'),
  statusAt: timestamp('status_at', { withTimezone: true }).notNull().defaultNow(),
  partnerReason: text('partner_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  noticeSeenAt: timestamp('notice_seen_at', { withTimezone: true }),
  cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
  cancelTries: integer('cancel_tries').notNull().default(0),
  cancelNextAt: timestamp('cancel_next_at', { withTimezone: true }).notNull().defaultNow(),
  pushState: text('push_state', { enum: ['pending', 'sent', 'refused', 'withdrawn'] })
    .notNull()
    .default('pending'),
  pushTries: integer('push_tries').notNull().default(0),
  nextPushAt: timestamp('next_push_at', { withTimezone: true }).notNull().defaultNow(),
  pushedAt: timestamp('pushed_at', { withTimezone: true }),
  scName: text('sc_name'),
  statusCheckedAt: timestamp('status_checked_at', { withTimezone: true }),
});
