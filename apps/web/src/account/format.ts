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
