import { useEffect } from 'react';
import { z } from 'zod';
import {
  UsageQueue,
  listViewEvents,
  type ListQuery,
  type ClientEventKind,
  type UsageSendResult,
  type ClientUsageEvent,
  type BrandStoreSection,
} from '@mygronext/shared';
import { ApiError, apiPost } from './api/client';

/**
 * Ruling 398: the web's usage events. Views are recorded here when the page is actually shown
 * (never from a read, never from a fetch ahead), kept in memory only (Ruling 396: the web never
 * uses browser storage) and sent in batches to POST /v1/events. Log out and a firm switch wipe
 * them, so an event is never sent for another session or firm. There is no opt-out (owner):
 * the privacy notice says recording is part of the service.
 */
export async function sendUsage(events: ClientUsageEvent[]): Promise<UsageSendResult> {
  try {
    await apiPost('/events', { events }, z.unknown());
    return 'sent';
  } catch (err) {
    // No connection or rate limited: keep them for the next try. Anything else: drop.
    if (err instanceof ApiError && (err.code === 'network' || err.status === 429)) return 'retry';
    return 'drop';
  }
}

export const usage = new UsageQueue({ send: sendUsage });

export function recordUsage(
  kind: ClientEventKind,
  subjectId?: string,
  section?: BrandStoreSection,
): void {
  usage.record(kind, subjectId, section);
  if (usage.size() >= 20) void usage.flush();
}

/** Records the view once when the page shows (and again when its subject changes). */
export function useUsageView(kind: ClientEventKind, subjectId?: string | null): void {
  useEffect(() => {
    if (subjectId === null) return;
    recordUsage(kind, subjectId);
  }, [kind, subjectId]);
}

/** Every 30 seconds, and when the tab is hidden, what waits is sent. Returns the stop. */
export function startUsageFlush(): () => void {
  const t = setInterval(() => void usage.flush(), 30_000);
  const hide = () => {
    if (document.visibilityState === 'hidden') void usage.flush();
  };
  document.addEventListener('visibilitychange', hide);
  return () => {
    clearInterval(t);
    document.removeEventListener('visibilitychange', hide);
  };
}

/** A product list's views (its category, groups and brands), once per filter shown. */
export function useListView(q: ListQuery): void {
  const key = JSON.stringify(listViewEvents(q));
  useEffect(() => {
    for (const e of JSON.parse(key) as { kind: ClientEventKind; subjectId: string }[])
      recordUsage(e.kind, e.subjectId);
  }, [key]);
}
