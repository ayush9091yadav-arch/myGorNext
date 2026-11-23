import { z } from 'zod';
import { withAsOf } from './asof.js';
import { isoDate } from './account.js';

/*
 * Self-pickup booking (owner 23-11-2026, Ruling 402): "While adding order there is option for
 * delivery which he can choose! Self-pickup booking." A partner chooses Delivery to my shop
 * (the default, as before) or I'll collect: a branch, a date and a time slot, and optionally who
 * collects (a name, a mobile number or a vehicle number).
 *
 * The branches, the slots, the same-day cut-off and the closed dates belong to Sales Connect (its
 * pickup settings and the standard Holiday List): the worker reads them through the signed pickup
 * feed (docs/order-request-contract.md section 8) and the API books against the last good copy.
 * Until it has one, or when the copy is older than PICKUP_SETTINGS_STALE_HOURS, the defaults below
 * hold (the same values Sales Connect seeds; only Sunday is closed).
 */

// ---------------------------------------------------------------- settings (the pickup feed)

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const PickupBranchCode = z.string().regex(/^[A-Z0-9_-]{1,10}$/);
export const PickupSlotCode = z.string().regex(/^[0-9A-Za-z_-]{1,10}$/);

export const PickupBranch = z.strictObject({
  code: PickupBranchCode,
  name: z.string().min(1).max(40),
});
export type PickupBranch = z.infer<typeof PickupBranch>;

export const PickupSlot = z
  .strictObject({
    code: PickupSlotCode,
    label: z.string().min(1).max(30),
    start: HHMM,
    end: HHMM,
  })
  .refine((s) => s.start < s.end, { message: 'slot ends before it starts' });
export type PickupSlot = z.infer<typeof PickupSlot>;

/** The signed pickup feed, Sales Connect -> the worker (contract section 8). */
export const PickupSettingsFeed = z.strictObject({
  v: z.literal(1),
  kind: z.literal('pickup_settings'),
  generatedAt: z.iso.datetime(),
  branches: z.array(PickupBranch).min(1).max(10),
  slots: z.array(PickupSlot).min(1).max(12),
  sameDayCutoff: HHMM,
  leadMinutes: z.number().int().min(0).max(1440),
  daysAhead: z.number().int().min(0).max(14),
  openDates: z.array(isoDate).max(15),
});
export type PickupSettingsFeed = z.infer<typeof PickupSettingsFeed>;

/** What the API books against: the feed's values, or the defaults (openDates null = only Sunday closed). */
export interface PickupSettings {
  branches: readonly PickupBranch[];
  slots: readonly PickupSlot[];
  sameDayCutoff: string;
  leadMinutes: number;
  daysAhead: number;
  openDates: readonly string[] | null;
}

/** A stored feed older than this is not trusted; the defaults hold (Sunday closed only). */
export const PICKUP_SETTINGS_STALE_HOURS = 36;

/**
 * The defaults (owner 23-11-2026): the branches Surat, Ahmedabad and Baroda by their Sales
 * Connect codes (SRT, AHM, BARODA: the owner's "BRD" is BARODA there), pickup hours 10:00-19:00
 * in five slots, same-day booking until 12:00 with two hours' notice, up to 7 days ahead.
 */
export const DEFAULT_PICKUP_SETTINGS: PickupSettings = {
  branches: [
    { code: 'SRT', name: 'Surat' },
    { code: 'AHM', name: 'Ahmedabad' },
    { code: 'BARODA', name: 'Baroda' },
  ],
  slots: [
    { code: '10-12', label: '10 AM - 12 PM', start: '10:00', end: '12:00' },
    { code: '12-14', label: '12 - 2 PM', start: '12:00', end: '14:00' },
    { code: '14-16', label: '2 - 4 PM', start: '14:00', end: '16:00' },
    { code: '16-18', label: '4 - 6 PM', start: '16:00', end: '18:00' },
    { code: '18-19', label: '6 - 7 PM', start: '18:00', end: '19:00' },
  ],
  sameDayCutoff: '12:00',
  leadMinutes: 120,
  daysAhead: 7,
  openDates: null,
};

/** The settings from a stored feed, or the defaults when there is none or it is stale. */
export function pickupSettingsFrom(
  stored: { doc: unknown; syncedAt: Date } | null,
  nowMs: number,
): PickupSettings {
  if (stored === null) return DEFAULT_PICKUP_SETTINGS;
  if (nowMs - stored.syncedAt.getTime() > PICKUP_SETTINGS_STALE_HOURS * 3_600_000)
    return DEFAULT_PICKUP_SETTINGS;
  const f = PickupSettingsFeed.safeParse(stored.doc);
  if (!f.success) return DEFAULT_PICKUP_SETTINGS;
  return {
    branches: f.data.branches,
    slots: f.data.slots,
    sameDayCutoff: f.data.sameDayCutoff,
    leadMinutes: f.data.leadMinutes,
    daysAhead: f.data.daysAhead,
    openDates: f.data.openDates,
  };
}

// ---------------------------------------------------------------- dates and slots (IST)

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** IST date and minutes since IST midnight of an instant. */
function istNow(nowMs: number): { date: string; minutes: number } {
  const ist = new Date(nowMs + IST_MS);
  return {
    date: ist.toISOString().slice(0, 10),
    minutes: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

const isSunday = (iso: string): boolean => new Date(`${iso}T00:00:00Z`).getUTCDay() === 0;

/** Whether the date is open: in the feed's open dates, or (no feed) any day but Sunday. */
function dateOpen(s: PickupSettings, iso: string): boolean {
  return s.openDates === null ? !isSunday(iso) : s.openDates.includes(iso);
}

/** The slots one can still book on a date (today: before the cut-off, with the notice). */
export function pickupSlotsOn(s: PickupSettings, iso: string, nowMs: number): PickupSlot[] {
  const now = istNow(nowMs);
  if (iso < now.date || iso > addDays(now.date, s.daysAhead) || !dateOpen(s, iso)) return [];
  if (iso > now.date) return [...s.slots];
  if (now.minutes >= minutesOf(s.sameDayCutoff)) return [];
  return s.slots.filter((x) => minutesOf(x.start) >= now.minutes + s.leadMinutes);
}

export interface PickupDay {
  date: string;
  slots: PickupSlot[];
}

/** The dates one can book, with their slots: today (if still possible) up to daysAhead. */
export function pickupDays(s: PickupSettings, nowMs: number): PickupDay[] {
  const today = istNow(nowMs).date;
  const out: PickupDay[] = [];
  for (let i = 0; i <= s.daysAhead; i++) {
    const date = addDays(today, i);
    const slots = pickupSlotsOn(s, date, nowMs);
    if (slots.length > 0) out.push({ date, slots });
  }
  return out;
}

export type PickupProblem = 'pickup_branch' | 'pickup_date' | 'pickup_slot' | 'pickup_collector';

/** Why this booking cannot be taken now, or null. */
export function pickupProblem(
  s: PickupSettings,
  nowMs: number,
  b: { branch: string; date: string; slot: string },
): Exclude<PickupProblem, 'pickup_collector'> | null {
  if (!s.branches.some((x) => x.code === b.branch)) return 'pickup_branch';
  const day = pickupDays(s, nowMs).find((d) => d.date === b.date);
  if (day === undefined) return 'pickup_date';
  if (!day.slots.some((x) => x.code === b.slot)) return 'pickup_slot';
  return null;
}

// ---------------------------------------------------------------- who collects

export const COLLECTOR_NAME_MAX = 60;
export const COLLECTOR_NAME_RE = /^[\p{L}][\p{L} .'-]{0,59}$/u;
export const COLLECTOR_PHONE_RE = /^[6-9]\d{9}$/;
export const VEHICLE_RE = /^[A-Z0-9][A-Z0-9 -]{2,13}[A-Z0-9]$/;

export interface Collector {
  name: string | null;
  phone: string | null;
  vehicle: string | null;
}

/**
 * The "who will collect" fields as typed, cleaned: spaces trimmed and folded, a phone without
 * spaces, a leading +91 or 0, a vehicle number in capitals. All empty -> null.
 */
export function cleanCollector(
  c:
    | { name?: string | undefined; phone?: string | undefined; vehicle?: string | undefined }
    | undefined,
): Collector | null {
  if (c === undefined) return null;
  const name = (c.name ?? '').replace(/\s+/gu, ' ').trim();
  let phone = (c.phone ?? '').replace(/[\s-]/g, '');
  if (/^\+91\d{10}$/.test(phone)) phone = phone.slice(3);
  else if (/^0\d{10}$/.test(phone)) phone = phone.slice(1);
  const vehicle = (c.vehicle ?? '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (name === '' && phone === '' && vehicle === '') return null;
  return { name: name || null, phone: phone || null, vehicle: vehicle || null };
}

/** Whether cleaned collector fields are acceptable (each optional, each in its own shape). */
export function collectorOk(c: Collector | null): boolean {
  if (c === null) return true;
  return (
    (c.name === null || COLLECTOR_NAME_RE.test(c.name)) &&
    (c.phone === null || COLLECTOR_PHONE_RE.test(c.phone)) &&
    (c.vehicle === null || VEHICLE_RE.test(c.vehicle))
  );
}

// ---------------------------------------------------------------- API shapes

export const Fulfilment = z.enum(['delivery', 'pickup']);
export type Fulfilment = z.infer<typeof Fulfilment>;

/** The pickup part of a review or submit body, as the partner chose it. */
export const PickupChoice = z.strictObject({
  branch: z.string().max(20),
  date: isoDate,
  slot: z.string().max(20),
  collector: z
    .strictObject({
      name: z.string().max(120).optional(),
      phone: z.string().max(20).optional(),
      vehicle: z.string().max(30).optional(),
    })
    .optional(),
});
export type PickupChoice = z.infer<typeof PickupChoice>;

/** `GET /v1/orders/pickup-options`: where and when a partner can collect, as of now. */
export const PickupOptions = z.strictObject({
  branches: z.array(PickupBranch).max(10),
  days: z
    .array(
      z.strictObject({
        date: isoDate,
        slots: z.array(z.strictObject({ code: PickupSlotCode, label: z.string() })).max(12),
      }),
    )
    .max(15),
});
export type PickupOptions = z.infer<typeof PickupOptions>;
export const PickupOptionsResponse = withAsOf(PickupOptions);
export type PickupOptionsResponse = z.infer<typeof PickupOptionsResponse>;

/** A booked pickup as the review and the order show it. */
export const PickupView = z.strictObject({
  branch: PickupBranchCode,
  branchName: z.string(),
  date: isoDate,
  slot: PickupSlotCode,
  slotLabel: z.string(),
  collector: z
    .strictObject({
      name: z.string().nullable(),
      phone: z.string().nullable(),
      vehicle: z.string().nullable(),
    })
    .nullable(),
});
export type PickupView = z.infer<typeof PickupView>;

/** Where a pickup stands, from Sales Connect (status v3): booked, ready, collected. */
export const PickupState = z.enum(['booked', 'ready', 'collected']);
export type PickupState = z.infer<typeof PickupState>;

// ---------------------------------------------------------------- words

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-11-25" -> "Tue 25 Nov". */
export function pickupDateText(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "Today", "Tomorrow" or "Tue 25 Nov", for the date chips. */
export function pickupDayChip(iso: string, nowMs: number): { top: string; bottom: string } {
  const today = istNow(nowMs).date;
  const d = new Date(`${iso}T00:00:00Z`);
  const bottom = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  if (iso === today) return { top: 'Today', bottom };
  if (iso === addDays(today, 1)) return { top: 'Tomorrow', bottom };
  return { top: DAYS[d.getUTCDay()] ?? '', bottom };
}

function clock(hhmm: string): { h: string; ap: 'AM' | 'PM' } {
  const h24 = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { h: m === '00' ? String(h12) : `${h12}:${m}`, ap: h24 < 12 ? 'AM' : 'PM' };
}

/** "12:00"-"14:00" -> "12–2 PM"; "10:00"-"12:00" -> "10 AM–12 PM". */
export function slotText(start: string, end: string): string {
  const a = clock(start);
  const b = clock(end);
  return a.ap === b.ap ? `${a.h}–${b.h} ${b.ap}` : `${a.h} ${a.ap}–${b.h} ${b.ap}`;
}

/** "Surat" -> "Surat branch". */
export const branchText = (name: string): string => `${name} branch`;

/** "Self-pickup · Surat branch · Tue 25 Nov, 12–2 PM" (Ruling 402). */
export function pickupLine(p: Pick<PickupView, 'branchName' | 'date' | 'slotLabel'>): string {
  return `Self-pickup · ${branchText(p.branchName)} · ${pickupDateText(p.date)}, ${p.slotLabel}`;
}

/** "Ramesh · 98765 43210 · GJ05AB1234": who collects, for the review and the order. */
export function collectorText(c: PickupView['collector']): string {
  if (c === null) return '';
  const phone = c.phone === null ? null : `${c.phone.slice(0, 5)} ${c.phone.slice(5)}`;
  return [c.name, phone, c.vehicle].filter((x): x is string => x !== null).join(' · ');
}

export const PICKUP_STATE_LABELS: Readonly<Record<PickupState, string>> = {
  booked: 'Pickup booked',
  ready: 'Ready for pickup',
  collected: 'Collected',
};

/** Error words for the pickup codes (orderErrorText falls back here). */
export const PICKUP_ERROR_TEXT: Readonly<Record<PickupProblem | 'pickup_needed', string>> = {
  pickup_needed: 'Choose a branch, a day and a time to collect your order.',
  pickup_branch: 'Choose a branch to collect from.',
  pickup_date: 'That day cannot be booked any more. Choose another day.',
  pickup_slot: 'That time cannot be booked any more. Choose another time.',
  pickup_collector:
    'Check who will collect: a name in letters, a 10-digit mobile number, a vehicle number.',
};

// ---------------------------------------------------------------- the draft (web and app)

/**
 * The delivery choice as the partner left it, part of the order draft (Ruling 402): kept in
 * memory per firm while the app runs, so going back to the cart (or losing the connection) and
 * coming back keeps it. Placing the order still needs a connection (Ruling 396). Never written
 * to the device: who collects is personal data.
 */
export interface DeliveryDraft {
  fulfilment: Fulfilment;
  branch: string | null;
  date: string | null;
  slot: string | null;
  collector: { name: string; phone: string; vehicle: string };
}

export const emptyDeliveryDraft = (): DeliveryDraft => ({
  fulfilment: 'delivery',
  branch: null,
  date: null,
  slot: null,
  collector: { name: '', phone: '', vehicle: '' },
});

const drafts = new Map<string, DeliveryDraft>();
export const deliveryDraft = {
  get: (firmId: string): DeliveryDraft => drafts.get(firmId) ?? emptyDeliveryDraft(),
  set: (firmId: string, d: DeliveryDraft): void => void drafts.set(firmId, d),
  /** After the order went, or on sign-out / firm switch. */
  clear: (firmId?: string): void =>
    firmId === undefined ? drafts.clear() : void drafts.delete(firmId),
};

/**
 * The draft fitted to today's options: a branch, day or slot no longer offered is dropped
 * (the partner chooses again); a single branch is chosen for them.
 */
export function fitDraft(d: DeliveryDraft, o: PickupOptions): DeliveryDraft {
  const branch =
    d.branch !== null && o.branches.some((b) => b.code === d.branch)
      ? d.branch
      : o.branches.length === 1
        ? (o.branches[0]?.code ?? null)
        : null;
  const day = o.days.find((x) => x.date === d.date);
  const date = day === undefined ? null : day.date;
  const slot = day !== undefined && day.slots.some((s) => s.code === d.slot) ? d.slot : null;
  return { ...d, branch, date, slot };
}

/** The review body's delivery part for a draft, or the error code that stops it. */
export function draftBody(
  d: DeliveryDraft,
):
  | { ok: true; body: { fulfilment: 'pickup'; pickup: PickupChoice } }
  | { ok: false; code: 'pickup_branch' | 'pickup_needed' | 'pickup_collector' } {
  if (d.branch === null) return { ok: false, code: 'pickup_branch' };
  if (d.date === null || d.slot === null) return { ok: false, code: 'pickup_needed' };
  const c = cleanCollector(d.collector);
  if (!collectorOk(c)) return { ok: false, code: 'pickup_collector' };
  const collector =
    c === null
      ? undefined
      : {
          ...(c.name !== null && { name: c.name }),
          ...(c.phone !== null && { phone: c.phone }),
          ...(c.vehicle !== null && { vehicle: c.vehicle }),
        };
  return {
    ok: true,
    body: {
      fulfilment: 'pickup',
      pickup: {
        branch: d.branch,
        date: d.date,
        slot: d.slot,
        ...(collector !== undefined && { collector }),
      },
    },
  };
}
