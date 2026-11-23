import { z } from 'zod';
import { formatDmy } from './money.js';
import type { Badge } from './view.js';

/**
 * Dispatch and delivery on the invoice (Ruling 345, owner 23-11-2026: "show delivery status from
 * Xcelerate to app in invoice", with every dispatch detail Xcelerate holds). Only past facts:
 * what has happened to the invoice and the dispatch details on it. Never an expected date, a
 * driver or employee name or phone, a freight cost, an internal remark, stock or a serial.
 *
 * This file defines its own date schema so `account.ts` (DocumentRow) can import it without an
 * import cycle through `deliveries.ts`.
 */
const day = z.iso.date();

/** Where an invoice has got to. Each state is reached only by something that happened. */
export const DeliveryState = z.enum(['invoiced', 'dispatched', 'out_for_delivery', 'delivered']);
export type DeliveryState = z.infer<typeof DeliveryState>;

/** `OINV.U_LrNo` is typed text: shown only when it is a plain reference (Ruling 93). */
export const LR_NUMBER = /^[A-Za-z0-9/-]{1,30}$/;
/** An Indian registration number as SAP holds it, spaces and dashes taken out: GJ05CU1767. */
export const VEHICLE_NUMBER = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$/;
/** An e-way bill number is 12 digits. */
export const EWAY_BILL_NUMBER = /^[0-9]{12}$/;
/**
 * A transporter is the name of a registered transporter in SAP (the vendor `U_Trnsport` points
 * at, `OCRD.CardName` of a `VT…` card), never typed text: letters, digits, spaces and . & ( ) -.
 */
export const TRANSPORTER_NAME = /^[A-Za-z0-9][A-Za-z0-9 .&()-]{0,79}$/;

/** No delivery contract may carry a key that reads as a promise (Ruling 92). */
export const NO_PROMISE_KEYS = /eta|expected|estimat|promise|arriv/i;

/** The dispatch facts and delivery state of one invoice (Ruling 345). */
export const InvoiceDelivery = z.object({
  state: DeliveryState,
  /** The LR date, else the e-way bill date: the day the goods left. */
  dispatchedOn: day.nullable(),
  /** The day Xcelerate marked it out for delivery (only while that is the current state). */
  outForDeliveryOn: day.nullable(),
  deliveredOn: day.nullable(),
  lrNumber: z.string().regex(LR_NUMBER).nullable(),
  lrDate: day.nullable(),
  /** A registered transporter's name; null when GroNext's own vehicle took it or none is set. */
  transporter: z.string().regex(TRANSPORTER_NAME).nullable(),
  /** True when GroNext's own vehicle took the goods (`U_Trnsport` = SELF). */
  ownVehicle: z.boolean(),
  vehicleNumber: z.string().regex(VEHICLE_NUMBER).nullable(),
  ewayBillNumber: z.string().regex(EWAY_BILL_NUMBER).nullable(),
  ewayBillDate: day.nullable(),
});
export type InvoiceDelivery = z.infer<typeof InvoiceDelivery>;

/** "2026-11-21" -> "21-11" (the year is in the row's own date). */
const dm = (iso: string): string => `${iso.slice(8, 10)}-${iso.slice(5, 7)}`;

/**
 * The short chip on an invoice row in Documents: "Dispatched 21-11", "Out for delivery",
 * "Delivered 22-11". Nothing for an invoice that has not left yet.
 */
export function deliveryChip(d: InvoiceDelivery | null | undefined): Badge | null {
  if (!d) return null;
  switch (d.state) {
    case 'delivered':
      return { tone: 'paid', text: d.deliveredOn ? `Delivered ${dm(d.deliveredOn)}` : 'Delivered' };
    case 'out_for_delivery':
      return { tone: 'part', text: 'Out for delivery' };
    case 'dispatched':
      return {
        tone: 'neutral',
        text: d.dispatchedOn ? `Dispatched ${dm(d.dispatchedOn)}` : 'Dispatched',
      };
    default:
      return null;
  }
}

/** "GJ05CU1767" -> "GJ 05 CU 1767", as it reads on a number plate. */
export function formatVehicle(v: string): string {
  const m = /^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{1,4})$/.exec(v);
  return m ? [m[1], m[2], m[3], m[4]].filter((x) => x).join(' ') : v;
}

/** One step of the invoice's timeline: only steps that have happened are listed. */
export interface DeliveryStep {
  label: string;
  /** dd-mm-yyyy, or null when Xcelerate holds no date for the step. */
  on: string | null;
  /** A short line under the step, e.g. "LR 5911 · Mark Express Pvt Ltd". */
  note: string | null;
}

const rank: Readonly<Record<DeliveryState, number>> = {
  invoiced: 0,
  dispatched: 1,
  out_for_delivery: 2,
  delivered: 3,
};

/** Who took the goods, in plain words. */
export function carriedBy(d: InvoiceDelivery): string | null {
  if (d.transporter) return d.transporter;
  if (d.ownVehicle) return 'GroNext vehicle';
  return null;
}

/**
 * The invoice's timeline (Ruling 345): Invoiced, then Dispatched, Out for delivery and Delivered
 * as far as the invoice has got. Steps not reached are not shown (Ruling 92: no tracker of future
 * steps, no expected date).
 */
export function deliverySteps(invoiceDate: string, d: InvoiceDelivery): DeliveryStep[] {
  const steps: DeliveryStep[] = [{ label: 'Invoiced', on: formatDmy(invoiceDate), note: null }];
  const r = rank[d.state];
  if (r >= 1) {
    const note = [d.lrNumber ? `LR ${d.lrNumber}` : null, carriedBy(d)].filter(Boolean).join(' · ');
    steps.push({
      label: 'Dispatched',
      on: d.dispatchedOn ? formatDmy(d.dispatchedOn) : null,
      note: note || null,
    });
  }
  if (r >= 2)
    steps.push({
      label: 'Out for delivery',
      on:
        d.state === 'out_for_delivery' && d.outForDeliveryOn ? formatDmy(d.outForDeliveryOn) : null,
      note: null,
    });
  if (r >= 3)
    steps.push({
      label: 'Delivered',
      on: d.deliveredOn ? formatDmy(d.deliveredOn) : null,
      note: null,
    });
  return steps;
}

/** The "Dispatch details" block: label and value, only the facts Xcelerate holds. */
export function dispatchDetails(d: InvoiceDelivery): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const by = carriedBy(d);
  if (by) out.push({ label: 'Transporter', value: by });
  if (d.vehicleNumber) out.push({ label: 'Vehicle number', value: formatVehicle(d.vehicleNumber) });
  if (d.lrNumber) out.push({ label: 'LR number', value: d.lrNumber });
  if (d.lrDate) out.push({ label: 'LR date', value: formatDmy(d.lrDate) });
  if (d.ewayBillNumber) out.push({ label: 'E-way bill number', value: d.ewayBillNumber });
  if (d.ewayBillDate) out.push({ label: 'E-way bill date', value: formatDmy(d.ewayBillDate) });
  if (d.dispatchedOn) out.push({ label: 'Dispatched on', value: formatDmy(d.dispatchedOn) });
  if (d.state === 'delivered' && d.deliveredOn)
    out.push({ label: 'Delivered on', value: formatDmy(d.deliveredOn) });
  return out;
}
