import { stockKeysIn } from '@mygronext/shared';
import type { z } from 'zod';

/**
 * Ruling 549 (worker review finding 11): a status answer (orders, order issues, account
 * deletion) with ONE entry the schema refuses, or one entry carrying a stock-like key, used to
 * fail the whole answer; the same batch was asked again every run, so every order in it stopped
 * moving for good. Now the answer is read entry by entry: a bad entry is left out (its id, when
 * it has a well-formed one, is returned so the caller alerts and counts it as asked), and the
 * rest is applied.
 *
 * Only the entries are salvaged. A bad envelope (version, kind, the `unknown` list) or a
 * stock-like key outside the entries still refuses the whole answer, as before.
 */
export type Salvaged<T> =
  | {
      ok: true;
      data: T;
      dropped: { id: string | null; why: 'stock_key' | 'bad_shape'; paths: string[] }[];
    }
  | { ok: false; why: 'stock_key'; keys: string[] }
  | { ok: false; why: 'bad_shape'; paths: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pathsOf = (e: z.ZodError): string[] =>
  e.issues.slice(0, 5).map((i) => i.path.map(String).join('.') || '(root)');

export function salvageEntries<S extends z.ZodType>(
  raw: unknown,
  key: string,
  schema: S,
): Salvaged<z.infer<S>> {
  const whole = schema.safeParse(raw);
  const stock = stockKeysIn(raw);
  if (whole.success && stock.length === 0) return { ok: true, data: whole.data, dropped: [] };
  const doc = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const entries = doc !== null ? (doc as Record<string, unknown>)[key] : undefined;
  if (doc === null || !Array.isArray(entries))
    return stock.length > 0
      ? { ok: false, why: 'stock_key', keys: stock }
      : { ok: false, why: 'bad_shape', paths: whole.success ? [] : pathsOf(whole.error) };
  // The envelope alone (no entry) must be good and carry no stock-like key.
  const envelope = { ...doc, [key]: [] };
  const envStock = stockKeysIn(envelope);
  if (envStock.length > 0) return { ok: false, why: 'stock_key', keys: envStock };
  const env = schema.safeParse(envelope);
  if (!env.success) return { ok: false, why: 'bad_shape', paths: pathsOf(env.error) };
  const good: unknown[] = [];
  const dropped: { id: string | null; why: 'stock_key' | 'bad_shape'; paths: string[] }[] = [];
  for (const [i, e] of entries.entries()) {
    const rawId = (e as { id?: unknown } | null)?.id;
    const id = typeof rawId === 'string' && UUID.test(rawId) ? rawId : null;
    const s = stockKeysIn(e);
    if (s.length > 0) {
      dropped.push({ id, why: 'stock_key', paths: s.slice(0, 5).map((p) => `${key}.${i}.${p}`) });
      continue;
    }
    const one = schema.safeParse({ ...envelope, [key]: [e] });
    if (one.success) good.push(e);
    else dropped.push({ id, why: 'bad_shape', paths: pathsOf(one.error) });
  }
  const final = schema.safeParse({ ...doc, [key]: good });
  // Entries good one by one but not together (a duplicate id, a count cap): refuse as before.
  if (!final.success) return { ok: false, why: 'bad_shape', paths: pathsOf(final.error) };
  return { ok: true, data: final.data, dropped };
}
