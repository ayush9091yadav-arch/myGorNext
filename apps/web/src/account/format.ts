import { formatDrCr, formatInr, toPaise } from '@mygronext/shared';

export { formatDmy, formatDrCr, formatInr } from '@mygronext/shared';

const PARTS = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/** `18 Nov 2026, 2:05 pm`, in India time. */
export function formatWhen(iso: string): string {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const period = (p['dayPeriod'] ?? '').toLowerCase();
  return `${p['day']} ${p['month']} ${p['year']}, ${p['hour']}:${p['minute']} ${period}`;
}

/** A bucket or line amount: plain "₹1,000.00" when owed, "₹1,000.00 Cr" when in the partner's favour. */
export function formatAmount(m: string): string {
  return toPaise(m) < 0n ? formatDrCr(m) : formatInr(m);
}

const IST_MS = 330 * 60_000;

/** India time of an ISO instant as { date: "20-11-2026", time: "14:05" } (24-hour). */
export function istParts(iso: string): { date: string; time: string } {
  const s = new Date(new Date(iso).getTime() + IST_MS).toISOString();
  return { date: `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`, time: s.slice(11, 16) };
}
