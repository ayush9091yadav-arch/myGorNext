/**
 * Log lines without what can hold any digits (Ruling 172): the time, the process id and UUIDs.
 * For "no amount or code in the logs" checks.
 */
export function logBody(lines: readonly string[]): string {
  return lines
    .map((l) => {
      const rest = JSON.parse(l) as Record<string, unknown>;
      delete rest['time'];
      delete rest['pid'];
      return JSON.stringify(rest).replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        '<id>',
      );
    })
    .join('\n');
}
